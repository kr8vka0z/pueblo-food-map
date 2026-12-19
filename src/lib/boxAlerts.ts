/**
 * boxAlerts.ts — email-alert subscriptions (host/adopter/giver), the
 * cooldown-gated send path triggered from a check-in, and the confirm/stop/
 * resubscribe token flows shared by all three roles (Blessing Boxes
 * slice 6).
 *
 * WHY one table/module for three recipient kinds instead of three: a host
 * (added by an admin), an approved adopter (created on approval — see
 * boxAdopters.ts), and a giver (self-signed-up from a box's card) all need
 * the identical confirm/stop/cooldown machinery — writing it three times
 * would triple the surface area for the one bug this file exists to avoid
 * (double-sending, or emailing an unconfirmed/unsubscribed address). `role`
 * is the only thing that varies; every function here branches on it rather
 * than being copy-pasted per role.
 *
 * WHO GETS WHAT (rolesToNotify, below) — the task's own spec, restated here
 * since it's the one rule every other function in this file exists to
 * serve: host + approved adopters get an email when a box is reported
 * EMPTY or has a PROBLEM. Givers get an email when their chosen box is
 * reported EMPTY or LOW. Givers NEVER get a problem report. **FILLED goes to
 * ALL THREE roles** — host, adopter, AND giver — since a "someone just
 * filled it" report is good news every subscriber cares about, not only the
 * people who'd otherwise get an empty/problem alert. The free-text note on
 * a 'filled'/'problem' check-in is NEVER included in any email this file
 * sends — every function here takes only `kind`/`boxName`/`boxUrl`,
 * structurally no parameter exists for a note to travel through.
 *
 * ONLY ON CHANGE: an 'empty'/'low'/'filled' check-in only triggers an alert
 * if the box's status computed from check-ins BEFORE this one wasn't
 * already that value — a box sitting empty for a week shouldn't re-alert on
 * every subsequent "still empty" tap, and a box that's already 'stocked'
 * shouldn't re-alert on a second "filled" tap right behind the first.
 * 'problem' has no such gate (every report is independently worth
 * flagging). See notifyBoxAlerts()'s own header for how the caller (the
 * checkins route) supplies `prevStatus`.
 *
 * COOLDOWN (empty/low/problem only): at most one alert email per
 * subscription per ALERT_COOLDOWN_HOURS (6) — claimed ATOMICALLY, before
 * any Resend call, via one `UPDATE ... WHERE last_alerted_at IS NULL OR < ?
 * RETURNING ...` statement (claimAlertRecipients). A read-then-write
 * ("SELECT eligible rows, then UPDATE each") would let two overlapping
 * check-ins both read "not yet cooled down" and both send — same race
 * checkinRateLimit.ts's own header warns against for its unrelated counter.
 *
 * FILLED IS A SEPARATE CAP, deliberately NOT this cooldown: the whole point
 * of a filled alert is that "it's been filled" can (and should) follow an
 * "it's empty" alert minutes later — gating it behind the same 6-hour
 * cooldown would silently swallow the good news for anyone who was just
 * alerted about the empty box. Instead every confirmed subscription is read
 * (claimFilledAlertRecipients, below — this SELECT never writes
 * last_alerted_at at all), then claimed one subscription at a time against
 * checkinRateLimit.ts's shared D1 counter under ALERT_FILLED_SUB_RATE_SCOPE,
 * capped at MAX_FILLED_ALERTS_PER_SUB_PER_HOUR — the cap that actually
 * matters here is "don't double-mail the same subscription for what reads
 * as the same filled event," not "wait N hours between any two alerts."
 *
 * NEVER BLOCKS THE CHECK-IN: notifyBoxAlerts() is called from the checkins
 * route wrapped end-to-end in try/catch, via ctx.waitUntil() when a live
 * ExecutionContext is available (falls back to an un-awaited, caught
 * promise otherwise) — a Resend outage, a missing alert_subscriptions table
 * (migration 0010 not yet applied on this environment), or any other
 * failure here must degrade to a console warning, never fail or slow the
 * check-in response itself.
 */

import { checkAndIncrement } from "@/lib/checkinRateLimit";
import { composeEmail, sendResendBatch, sendResendEmail, unsubscribeHeaders, type OutboundEmail } from "@/lib/emailSend";
import { isWithinConfirmWindow, randomHexToken } from "@/lib/alertTokens";
import { logFormFailure } from "@/lib/logger";
import type { Locale } from "@/lib/i18n";
import type { BoxStatus, CheckinKind } from "@/lib/blessingBoxes";

export const ALERT_COOLDOWN_HOURS = 6;
const ALERT_COOLDOWN_MS = ALERT_COOLDOWN_HOURS * 60 * 60 * 1000;

/** Per recipient address, per hour — shared by the adopt and giver-alert sign-up routes. */
const MAX_EMAIL_TARGET_PER_HOUR = 3;
/**
 * Site-wide, per hour, shared by the same two routes. 2026-09-18 security
 * review, item 5: raised 60 -> 300 — 60/hour across both routes was tight
 * enough to plausibly false-positive during ordinary sitewide traffic; 300
 * keeps the "catch a real flood" purpose without that risk, matching the
 * checkins route's own 300/hour reasoning.
 */
const MAX_EMAIL_GLOBAL_PER_HOUR = 300;

/**
 * The email-flood caps for the two public routes that send a confirm email
 * to a caller-supplied address (POST /api/public/blessing-boxes/[id]/adopt
 * and .../alerts). Both draw from ONE combined budget, so the scopes and caps
 * live here once. Per-address cap first, then the site-wide cap; a rejected
 * per-address check never touches the site-wide counter. Returns the error
 * code the caller answers with (429), or null when both caps allow the send.
 * Callers run this only after validation and the box lookup — see the adopt
 * route's header, item 5.
 */
export async function checkAlertEmailFloodCaps(
  db: D1Database,
  secret: string,
  email: string,
): Promise<null | "rate_limit_email" | "rate_limit_global"> {
  if (!(await checkAndIncrement(db, secret, { scope: "alert-email-target", id: email }, MAX_EMAIL_TARGET_PER_HOUR))) {
    return "rate_limit_email";
  }
  if (!(await checkAndIncrement(db, secret, { scope: "alert-email-global", id: "global" }, MAX_EMAIL_GLOBAL_PER_HOUR))) {
    return "rate_limit_global";
  }
  return null;
}

/** ponytail: a hard, inline cap on recipients per event rather than a queue — fine at Pueblo's real subscriber volume; if a box ever legitimately needs to alert more than 200 people from one check-in, the upgrade path is a durable queue (e.g. a D1-backed outbox table drained by a scheduled worker) instead of this synchronous batch send. */
export const MAX_ALERT_RECIPIENTS_PER_EVENT = 200;

export type AlertRole = "host" | "adopter" | "giver";
type AlertableKind = Extract<CheckinKind, "empty" | "low" | "problem" | "filled">;

export interface AlertSubscriptionRow {
  id: number;
  role: AlertRole;
  venue_id: string;
  email: string;
  adopter_id: number | null;
  confirmed_at: string | null;
  confirm_token: string;
  unsubscribe_token: string;
  unsubscribed_at: string | null;
  last_alerted_at: string | null;
  created_at: string;
  /** The UI locale this recipient was using at signup (0011) — every email this subscription's own lifecycle sends renders in ONLY this language. */
  lang: Locale;
}

// ─── Who gets what ──────────────────────────────────────────────────────────

/**
 * The one place "who gets what" is encoded — see this file's own header.
 * `prevStatus` is required for 'empty'/'low'/'filled' (the kinds that gate
 * on a status CHANGE) and ignored for 'problem' (which always qualifies,
 * every report is independently worth flagging).
 */
export function rolesToNotify(kind: AlertableKind, prevStatus: BoxStatus | null): AlertRole[] {
  if (kind === "problem") return ["host", "adopter"];
  if (kind === "empty") return prevStatus === "empty" ? [] : ["host", "adopter", "giver"];
  if (kind === "low") return prevStatus === "low" ? [] : ["giver"];
  if (kind === "filled") return prevStatus === "stocked" ? [] : ["host", "adopter", "giver"];
  return [];
}

// ─── Recipient claim (atomic, BEFORE any Resend call) ──────────────────────

interface ClaimedRecipient {
  id: number;
  email: string;
  unsubscribe_token: string;
  /** Needed so the batched send below (notifyBoxAlerts) can compose each recipient's own email in ITS OWN language, not one shared lang for the whole batch. */
  lang: Locale;
}

function claimRecipientsSql(roleCount: number): string {
  const placeholders = Array(roleCount).fill("?").join(", ");
  // LIMIT is a fixed internal constant (MAX_ALERT_RECIPIENTS_PER_EVENT),
  // never user input — inlined rather than bound, since SQLite/D1's support
  // for a bound parameter in LIMIT position is inconsistent across drivers.
  return `
    UPDATE alert_subscriptions
    SET last_alerted_at = ?
    WHERE id IN (
      SELECT id FROM alert_subscriptions
      WHERE venue_id = ? AND role IN (${placeholders})
        AND confirmed_at IS NOT NULL AND unsubscribed_at IS NULL
        AND (last_alerted_at IS NULL OR last_alerted_at < ?)
      LIMIT ${MAX_ALERT_RECIPIENTS_PER_EVENT}
    )
    RETURNING id, email, unsubscribe_token, lang
  `;
}

/**
 * Atomically claims every eligible (confirmed, not unsubscribed, cooled
 * down) subscription for `venueId`/`roles` — the UPDATE itself is the claim,
 * so only rows this call actually claims are ever emailed (see this file's
 * own header, COOLDOWN).
 */
export async function claimAlertRecipients(
  db: D1Database,
  venueId: string,
  roles: AlertRole[],
  now: Date,
): Promise<ClaimedRecipient[]> {
  if (roles.length === 0) return [];
  const cooldownThreshold = new Date(now.getTime() - ALERT_COOLDOWN_MS).toISOString();
  const result = await db
    .prepare(claimRecipientsSql(roles.length))
    .bind(now.toISOString(), venueId, ...roles, cooldownThreshold)
    .all<ClaimedRecipient>();
  return result.results ?? [];
}

// ─── Filled recipient claim — a SEPARATE cap, NOT the 6h cooldown above ────
// See this file's own header, "FILLED IS A SEPARATE CAP," for why 'filled'
// can't reuse claimAlertRecipients: the 6-hour cooldown exists to stop
// re-alerting on every "still empty" tap, but a filled report is exactly
// the good news someone who was JUST alerted about an empty box should
// still hear about minutes later.

export const ALERT_FILLED_SUB_RATE_SCOPE = "alert-filled-sub";
/** ponytail: fixed at 1/hour rather than configurable — multiple people independently reporting the same fill inside an hour is expected, ordinary use; the cap only exists to stop mailing the SAME subscription twice for what reads as the same event. If a future need arises for a different cadence, thread it through as a parameter instead of changing this constant's meaning. */
export const MAX_FILLED_ALERTS_PER_SUB_PER_HOUR = 1;

function selectUncappedFilledRecipientsSql(roleCount: number): string {
  const placeholders = Array(roleCount).fill("?").join(", ");
  // No cooldown filter and no UPDATE — this SELECT never touches
  // last_alerted_at, unlike claimRecipientsSql above (this file's own
  // header, "does not modify last_alerted_at").
  return `
    SELECT id, email, unsubscribe_token, lang FROM alert_subscriptions
    WHERE venue_id = ? AND role IN (${placeholders})
      AND confirmed_at IS NOT NULL AND unsubscribed_at IS NULL
    LIMIT ${MAX_ALERT_RECIPIENTS_PER_EVENT}
  `;
}

/**
 * Every confirmed, not-unsubscribed subscription for `venueId`/`roles`
 * (ignoring the 6h cooldown entirely), each then claimed ONE AT A TIME
 * against ALERT_FILLED_SUB_RATE_SCOPE — checkinRateLimit.ts's shared,
 * atomic D1 counter, scoped by subscription id — BEFORE any Resend call, so
 * only a subscription that wins its own claim this hour is ever emailed.
 * checkAndIncrement already fails CLOSED on any D1 error (its own header):
 * a limiter outage here means fewer filled emails go out, never a failed or
 * slowed check-in.
 */
export async function claimFilledAlertRecipients(
  db: D1Database,
  venueId: string,
  roles: AlertRole[],
  rateLimitSecret: string,
  now: Date,
): Promise<ClaimedRecipient[]> {
  if (roles.length === 0) return [];
  const candidates = await db
    .prepare(selectUncappedFilledRecipientsSql(roles.length))
    .bind(venueId, ...roles)
    .all<ClaimedRecipient>();

  const claimed: ClaimedRecipient[] = [];
  for (const candidate of candidates.results ?? []) {
    const allowed = await checkAndIncrement(
      db,
      rateLimitSecret,
      { scope: ALERT_FILLED_SUB_RATE_SCOPE, id: String(candidate.id) },
      MAX_FILLED_ALERTS_PER_SUB_PER_HOUR,
      now,
    );
    if (allowed) claimed.push(candidate);
  }
  return claimed;
}

// ─── Email content ──────────────────────────────────────────────────────────

// bodyLineKeys is an ARRAY (not a single key) so 'filled' can carry its own
// two-line body ("someone filled it" + "you'll hear from us again when it
// needs filling") ahead of the shared box-link/stop-link lines every kind
// gets — see buildAlertEmail below.
const ALERT_COPY: Record<AlertableKind, { subjectKey: string; bodyLineKeys: string[] }> = {
  empty: { subjectKey: "email.alert.empty.subject", bodyLineKeys: ["email.alert.empty.line1"] },
  low: { subjectKey: "email.alert.low.subject", bodyLineKeys: ["email.alert.low.line1"] },
  problem: { subjectKey: "email.alert.problem.subject", bodyLineKeys: ["email.alert.problem.line1"] },
  filled: { subjectKey: "email.alert.filled.subject", bodyLineKeys: ["email.alert.filled.line1", "email.alert.filled.line2"] },
};

/** Builds one recipient's alert email — its OWN stop link, never a shared one, and its OWN lang (a batched send can mix EN and ES recipients in one call). */
function buildAlertEmail(opts: {
  to: string;
  unsubscribeToken: string;
  kind: AlertableKind;
  boxName: string;
  boxUrl: string;
  origin: string;
  lang: Locale;
}): OutboundEmail {
  const copy = ALERT_COPY[opts.kind];
  const { stopApiUrl, stopPageUrl } = stopLinks(opts.origin, opts.unsubscribeToken);
  const { subject, text, html } = composeEmail({
    lang: opts.lang,
    subjectKey: copy.subjectKey,
    bodyLineKeys: [...copy.bodyLineKeys, "email.alert.line2", "email.stopLine"],
    vars: { box: opts.boxName, url: opts.boxUrl, stopUrl: stopPageUrl },
  });
  return { to: opts.to, subject, text, html, headers: unsubscribeHeaders(stopApiUrl) };
}

// ─── Orchestration — called from the checkins route ────────────────────────

export interface NotifyBoxAlertsInput {
  venueId: string;
  kind: CheckinKind;
  /** Box status computed from check-ins BEFORE this one — null when unknown/unavailable, treated as "not already this status" (i.e. an alert still fires). */
  prevStatus: BoxStatus | null;
  origin: string;
  /**
   * Required only for kind 'filled' — the same CHECKIN_RATE_LIMIT_SECRET the
   * checkins route already has in hand, needed to claim each subscription's
   * own per-hour cap (claimFilledAlertRecipients, this file's own header
   * "FILLED IS A SEPARATE CAP"). Optional on the type since every other kind
   * never reads it; missing it on a 'filled' call fails CLOSED (no filled
   * emails sent) rather than skipping the cap or reusing the unrelated 6h
   * cooldown.
   */
  rateLimitSecret?: string;
  now?: Date;
}

/**
 * The checkins route's one entry point. Fully self-contained failure
 * handling — see this file's own header, NEVER BLOCKS THE CHECK-IN. Looks up
 * the box's own name (never trusts a caller-supplied one, so a stale name
 * can't leak into an email) and its public URL, computes which roles
 * qualify, claims recipients, and sends via ONE batched Resend call.
 */
export async function notifyBoxAlerts(db: D1Database, input: NotifyBoxAlertsInput): Promise<void> {
  if (input.kind !== "empty" && input.kind !== "low" && input.kind !== "problem" && input.kind !== "filled") return;
  const kind = input.kind;
  const now = input.now ?? new Date();

  const roles = rolesToNotify(kind, input.prevStatus);
  if (roles.length === 0) return;

  let recipients: ClaimedRecipient[];
  if (kind === "filled") {
    if (!input.rateLimitSecret) return; // see NotifyBoxAlertsInput's own header — fail closed
    recipients = await claimFilledAlertRecipients(db, input.venueId, roles, input.rateLimitSecret, now);
  } else {
    recipients = await claimAlertRecipients(db, input.venueId, roles, now);
  }
  if (recipients.length === 0) return;

  const boxRow = await db.prepare("SELECT name FROM venues WHERE id = ?").bind(input.venueId).first<{ name: string }>();
  const boxName = boxRow?.name ?? input.venueId;
  const boxUrl = `${input.origin}/box/${encodeURIComponent(input.venueId)}`;

  const emails = recipients.map((r) =>
    buildAlertEmail({
      to: r.email,
      unsubscribeToken: r.unsubscribe_token,
      kind,
      boxName,
      boxUrl,
      origin: input.origin,
      lang: r.lang,
    }),
  );
  try {
    await sendResendBatch(emails);
  } catch (err) {
    // 2026-09-18 security review, item 13: these recipients were already
    // CLAIMED above (their last_alerted_at is set — see claimAlertRecipients'
    // own header) before this send even started, so a failure here means
    // they lose this alert silently unless it's logged. Count only, never
    // addresses (this file's own PII posture, logger.ts's own PII rule) —
    // still rethrown, since the caller (the checkins route, via
    // ctx.waitUntil) is what actually needs to catch and swallow this so it
    // never blocks the check-in itself (see this file's own header).
    logFormFailure("alerts", "send_failed", {
      recipientCount: emails.length,
      message: err instanceof Error ? err.message : "unknown error",
    });
    throw err;
  }
}

// ─── Giver sign-up (self-service, double opt-in) ───────────────────────────

export type GiverSignupAction = "new" | "resend" | "noop" | "reactivate";

interface ExistingGiverRow {
  id: number;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
}

/** Matches D1/SQLite's UNIQUE-violation error message shape — see upsertGiverSubscription's own header. */
function isUniqueConstraintError(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

async function selectExistingGiverRow(db: D1Database, venueId: string, email: string): Promise<ExistingGiverRow | null> {
  return db
    .prepare("SELECT id, confirmed_at, unsubscribed_at FROM alert_subscriptions WHERE role = 'giver' AND venue_id = ? AND email = ?")
    .bind(venueId, email)
    .first<ExistingGiverRow>();
}

/**
 * The three "a row already exists" branches, shared by both the ordinary
 * path and the race-recovery path below. `lang` is the value freshly
 * submitted THIS time (the caller's own current page locale) — on
 * resend/reactivate it OVERWRITES the row's stored lang (the person may be
 * re-signing up from a page in a different language than their original
 * attempt), never on noop, since noop sends no email and touches no row.
 */
async function upsertForExistingGiverRow(
  db: D1Database,
  existing: ExistingGiverRow,
  lang: Locale,
  now: Date,
): Promise<{ action: GiverSignupAction; confirmToken: string | null }> {
  if (existing.confirmed_at && !existing.unsubscribed_at) {
    return { action: "noop", confirmToken: null };
  }

  const action: GiverSignupAction = existing.unsubscribed_at ? "reactivate" : "resend";
  const confirmToken = randomHexToken();
  await db
    .prepare(
      "UPDATE alert_subscriptions SET confirm_token = ?, created_at = ?, confirmed_at = NULL, unsubscribed_at = NULL, lang = ? WHERE id = ?",
    )
    .bind(confirmToken, now.toISOString(), lang, existing.id)
    .run();
  return { action, confirmToken };
}

/**
 * Upsert semantics exactly per the task's own spec:
 *   - no row yet -> insert (unconfirmed), action "new"
 *   - row exists, unconfirmed, still active -> rotate the token AND
 *     created_at (so the 7-day confirm window restarts from THIS resend,
 *     not the original signup — a resent link that's already stale on
 *     arrival would be a worse bug than the extra column write), action
 *     "resend"
 *   - row exists, confirmed, active -> send nothing, action "noop"
 *   - row exists, previously unsubscribed -> clear unsubscribed_at AND
 *     confirmed_at, rotate the token, action "reactivate" (needs a fresh
 *     confirm — the fact someone once stopped this address is exactly the
 *     case double opt-in exists to re-check)
 * Every branch returns the SAME shape so the route can send the SAME
 * generic "check your email" response regardless of which happened — no
 * enumeration of whether an address was already subscribed.
 *
 * RACE SAFETY (2026-09-18 security review, item 9): the SELECT-then-INSERT
 * above isn't atomic — two concurrent signups for the same venue+email can
 * both pass the "no existing row" SELECT before either INSERTs. The
 * UNIQUE(role, venue_id, email) index (migrations/0010) then rejects
 * whichever INSERT loses the race. That isn't a real failure: the row now
 * exists (the winner's insert), so this catches the UNIQUE violation and
 * re-reads, falling through to the ordinary "existing row" branches above
 * exactly as if the SELECT had found it the first time.
 */
export async function upsertGiverSubscription(
  db: D1Database,
  input: { venueId: string; email: string; lang: Locale },
  now: Date = new Date(),
): Promise<{ action: GiverSignupAction; confirmToken: string | null }> {
  const existing = await selectExistingGiverRow(db, input.venueId, input.email);
  if (existing) {
    return upsertForExistingGiverRow(db, existing, input.lang, now);
  }

  const confirmToken = randomHexToken();
  try {
    await db
      .prepare(
        "INSERT INTO alert_subscriptions (role, venue_id, email, confirm_token, unsubscribe_token, created_at, lang) VALUES ('giver', ?, ?, ?, ?, ?, ?)",
      )
      .bind(input.venueId, input.email, confirmToken, randomHexToken(), now.toISOString(), input.lang)
      .run();
    return { action: "new", confirmToken };
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
    const reread = await selectExistingGiverRow(db, input.venueId, input.email);
    if (!reread) throw err; // shouldn't happen, but don't swallow a real failure
    return upsertForExistingGiverRow(db, reread, input.lang, now);
  }
}

/** The one-click API stop URL (List-Unsubscribe header) and the human stop page URL for a subscription's unsubscribe token. */
function stopLinks(origin: string, unsubscribeToken: string): { stopApiUrl: string; stopPageUrl: string } {
  return {
    stopApiUrl: `${origin}/api/public/alerts/stop?t=${unsubscribeToken}`,
    stopPageUrl: `${origin}/alerts/stop?t=${unsubscribeToken}`,
  };
}

/** Sends the giver's confirm email — no stop link (nothing to stop until confirmed), per the task's own list of which emails carry one. */
export async function sendGiverConfirmEmail(opts: { to: string; boxName: string; origin: string; confirmToken: string; lang: Locale }): Promise<void> {
  const url = `${opts.origin}/alerts/confirm?t=${opts.confirmToken}`;
  const { subject, text, html } = composeEmail({
    lang: opts.lang,
    subjectKey: "email.alertConfirm.subject",
    // "disclaimer" (item 7, 2026-09-18 security review) — see
    // boxAdopters.ts's sendAdopterConfirmEmail for the identical reasoning.
    bodyLineKeys: ["email.alertConfirm.line1", "email.alertConfirm.line2", "email.alertConfirm.cta", "email.alertConfirm.disclaimer"],
    vars: { box: opts.boxName, url },
  });
  await sendResendEmail({ to: opts.to, subject, text, html });
}

// ─── Host management (admin-only) ──────────────────────────────────────────

export type HostAddResult = "added" | "already" | "refused";

interface ExistingHostRow {
  id: number;
  unsubscribed_at: string | null;
}

export async function loadHostSubscriptions(db: D1Database, venueId: string): Promise<{ id: number; email: string }[]> {
  const result = await db
    .prepare("SELECT id, email FROM alert_subscriptions WHERE role = 'host' AND venue_id = ? AND unsubscribed_at IS NULL ORDER BY created_at ASC")
    .bind(venueId)
    .all<{ id: number; email: string }>();
  return result.results ?? [];
}

/** Distinct people with an active, confirmed alert subscription on a live blessing box (all three roles receive empty-box emails). */
export async function countActiveAlertSubscribers(db: D1Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT a.email) AS n
       FROM alert_subscriptions a
       JOIN venues v ON v.id = a.venue_id AND v.category = 'blessing_box' AND v.status != 'archived'
       WHERE a.confirmed_at IS NOT NULL AND a.unsubscribed_at IS NULL`,
    )
    .first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/**
 * The read half of POST's add flow — kept separate from the INSERT
 * statement below (2026-09-18 security review, item 8) so the route can
 * build the INSERT and an audit_log INSERT together and run both in ONE
 * db.batch(), the same atomic pairing the box-adopters approve/reject
 * routes already use. A plain `await ...run()` here couldn't be batched
 * with a second statement.
 */
export async function findHostSubscription(db: D1Database, venueId: string, email: string): Promise<ExistingHostRow | null> {
  return db
    .prepare("SELECT id, unsubscribed_at FROM alert_subscriptions WHERE role = 'host' AND venue_id = ? AND email = ?")
    .bind(venueId, email)
    .first<ExistingHostRow>();
}

/**
 * The statement the host-alerts POST route adds to its db.batch() — only
 * called after findHostSubscription() above has already confirmed no row
 * exists (an admin-vouched host starts ALREADY confirmed, per the task's
 * own spec — no double opt-in the way there is for an adopter/giver).
 *
 * Also returns the unsubscribe token it bound, for the welcome email: a
 * plain INSERT (no ON CONFLICT), so once the batch commits the bound token
 * IS the stored one, and the route needs no read-back.
 */
export function insertHostSubscriptionStatement(
  db: D1Database,
  input: { venueId: string; email: string; lang: Locale },
  now: Date = new Date(),
): { statement: ReturnType<D1Database["prepare"]>; unsubscribeToken: string } {
  const unsubscribeToken = randomHexToken();
  const statement = db
    .prepare(
      "INSERT INTO alert_subscriptions (role, venue_id, email, confirm_token, unsubscribe_token, confirmed_at, created_at, lang) VALUES ('host', ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(input.venueId, input.email, randomHexToken(), unsubscribeToken, now.toISOString(), now.toISOString(), input.lang);
  return { statement, unsubscribeToken };
}

/**
 * The statement the host-alerts DELETE route adds to its db.batch() (see
 * insertHostSubscriptionStatement's own header for why this is a statement
 * builder, not a function that runs itself) — per the task's own literal
 * spec, sets unsubscribed_at (does not hard-delete the row).
 *
 * ALSO rotates unsubscribe_token (2026-09-18 security review, item 2,
 * BLOCKER): a host removed by an admin — or a rejected/removed adopter, see
 * unsubscribeAdopterSubscriptionStatement below — kept their OLD
 * unsubscribe_token live. That token is the exact value resubscribeByToken
 * looks up by, so anyone still holding a copy of an old alert email (the
 * stop link in every alert this row ever received) could resubscribe
 * themselves right back after the admin explicitly removed them. Rotating
 * the token in the SAME statement that sets unsubscribed_at makes the old
 * link permanently dead the instant this runs — there is no window where
 * the old token is simultaneously "unsubscribed" and still resubscribable.
 */
export function removeHostSubscriptionStatement(
  db: D1Database,
  venueId: string,
  email: string,
  now: Date = new Date(),
): ReturnType<D1Database["prepare"]> {
  return db
    .prepare(
      "UPDATE alert_subscriptions SET unsubscribed_at = ?, unsubscribe_token = ? WHERE role = 'host' AND venue_id = ? AND email = ? AND unsubscribed_at IS NULL",
    )
    .bind(now.toISOString(), randomHexToken(), venueId, email);
}

/** Best-effort "you'll now get alerts" email to a newly-added host — no stop-link omission here, this IS a welcome email per the task's own list. */
export async function sendHostWelcomeEmail(opts: { to: string; boxName: string; origin: string; unsubscribeToken: string; lang: Locale }): Promise<void> {
  const { stopApiUrl, stopPageUrl } = stopLinks(opts.origin, opts.unsubscribeToken);
  const { subject, text, html } = composeEmail({
    lang: opts.lang,
    subjectKey: "email.hostWelcome.subject",
    bodyLineKeys: ["email.hostWelcome.line1", "email.hostWelcome.line2", "email.stopLine"],
    vars: { box: opts.boxName, stopUrl: stopPageUrl },
  });
  await sendResendEmail({ to: opts.to, subject, text, html, headers: unsubscribeHeaders(stopApiUrl) });
}

// ─── Adopter approval side effects (statements for the approve/reject db.batch()) ──
// Both functions below return ReturnType<D1Database["prepare"]> rather than
// the ambient D1PreparedStatement type — that type isn't among
// cloudflare-env.d.ts's narrow runtime imports (see that file's own header
// for why this project avoids a bare `wrangler types` include), and
// deriving it from D1Database's own method signature avoids adding a second
// ambient import for one local type — same convention adminProposals.ts
// already uses for its own batch()-bound statement.

/**
 * The statement the box-adopters approve route adds to its atomic
 * db.batch() — an upsert, NOT a plain INSERT OR IGNORE (2026 review
 * correction to the task's own literal wording): a re-approved adopter
 * whose email had a PRIOR subscription row that was later unsubscribed
 * (rejected/removed, or their own stop click) would otherwise stay
 * unsubscribed forever, since INSERT OR IGNORE leaves an existing row
 * untouched on the UNIQUE(role, venue_id, email) conflict. ON CONFLICT DO
 * UPDATE reactivates that row (clears unsubscribed_at, repoints adopter_id
 * at the newly-approved application, refreshes confirmed_at) while leaving
 * its existing confirm/unsubscribe tokens intact — the newly-generated
 * tokens bound into the INSERT branch are only used on a genuine first
 * insert.
 *
 * `lang` is the box_adopters row's OWN lang (the applicant's signup-time
 * locale) — the alert subscription this creates INHERITS it, rather than
 * defaulting to 'en' or asking the applicant to pick again. The ON CONFLICT
 * branch also overwrites lang on a re-approval, same "the newest submitted
 * value wins" reasoning upsertForExistingGiverRow's own header gives for its
 * resend/reactivate branches.
 */
export function upsertApprovedAdopterSubscriptionStatement(
  db: D1Database,
  input: { venueId: string; email: string; adopterId: number; timestamp: string; lang: Locale },
): ReturnType<D1Database["prepare"]> {
  return db
    .prepare(
      `INSERT INTO alert_subscriptions (role, venue_id, email, adopter_id, confirmed_at, confirm_token, unsubscribe_token, created_at, lang)
       VALUES ('adopter', ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(role, venue_id, email) DO UPDATE SET
         unsubscribed_at = NULL,
         adopter_id = excluded.adopter_id,
         confirmed_at = excluded.confirmed_at,
         lang = excluded.lang`,
    )
    .bind(
      input.venueId,
      input.email,
      input.adopterId,
      input.timestamp,
      randomHexToken(),
      randomHexToken(),
      input.timestamp,
      input.lang,
    );
}

/**
 * The statement the box-adopters reject route adds to its atomic db.batch()
 * when rejecting a PREVIOUSLY APPROVED adopter (the "Remove" action) —
 * stops their alerts, never touches box_adopters.status's own row (that's
 * the caller's separate UPDATE). A no-op (0 rows) when no subscription
 * exists yet, e.g. rejecting a still-pending application.
 *
 * ALSO rotates unsubscribe_token (2026-09-18 security review, item 2,
 * BLOCKER) — see removeHostSubscriptionStatement's own header for why: an
 * admin-removed adopter's old stop link must die with the removal, or
 * anyone still holding that link (it went out in every alert email this
 * subscription ever received) could resubscribe the removed adopter right
 * back.
 */
export function unsubscribeAdopterSubscriptionStatement(
  db: D1Database,
  adopterId: number,
  timestamp: string,
): ReturnType<D1Database["prepare"]> {
  return db
    .prepare(
      "UPDATE alert_subscriptions SET unsubscribed_at = ?, unsubscribe_token = ? WHERE role = 'adopter' AND adopter_id = ? AND unsubscribed_at IS NULL",
    )
    .bind(timestamp, randomHexToken(), adopterId);
}

/** Best-effort "you're approved" email to a newly-approved adopter. */
export async function sendAdopterApprovedEmail(opts: {
  to: string;
  boxName: string;
  displayName: string;
  origin: string;
  unsubscribeToken: string;
  /** The adopter's own signup-time locale (BoxAdopterRow.lang). */
  lang: Locale;
}): Promise<void> {
  const { stopApiUrl, stopPageUrl } = stopLinks(opts.origin, opts.unsubscribeToken);
  const { subject, text, html } = composeEmail({
    lang: opts.lang,
    subjectKey: "email.adoptApproved.subject",
    bodyLineKeys: ["email.adoptApproved.line1", "email.adoptApproved.line2", "email.stopLine"],
    vars: { box: opts.boxName, displayName: opts.displayName, stopUrl: stopPageUrl },
  });
  await sendResendEmail({ to: opts.to, subject, text, html, headers: unsubscribeHeaders(stopApiUrl) });
}

// ─── Confirm / stop / resubscribe (giver + host + adopter shared tokens) ───

export async function findSubscriptionByConfirmToken(db: D1Database, token: string): Promise<AlertSubscriptionRow | null> {
  return db.prepare("SELECT * FROM alert_subscriptions WHERE confirm_token = ?").bind(token).first<AlertSubscriptionRow>();
}

/** Idempotent — returns true only the FIRST time a row is actually confirmed (mirrors boxAdopters.ts's markAdopterEmailConfirmed), so a caller can decide whether to send a one-time notice. */
export async function confirmSubscription(db: D1Database, id: number, timestamp: string): Promise<boolean> {
  const result = await db
    .prepare("UPDATE alert_subscriptions SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL")
    .bind(timestamp, id)
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** True when `row`'s confirm token is still within its 7-day validity window (alertTokens.ts's shared CONFIRM_TOKEN_MAX_AGE_MS). */
export function isSubscriptionConfirmTokenValid(row: Pick<AlertSubscriptionRow, "created_at">, now: Date = new Date()): boolean {
  return isWithinConfirmWindow(row.created_at, now);
}

export type StopResult = "stopped" | "not_found" | "rate_limited";

/**
 * Looks up a subscription by its UNSUBSCRIBE token and stops it — the sole
 * caller is POST /api/public/alerts/stop (a route handler, never called
 * from the /alerts/stop PAGE's own GET). 2026-09-18 security review (item
 * 6): a GET-mutates page was found to be indistinguishable from a mail
 * scanner's link-prefetch, which would silently unsubscribe someone who
 * never asked to be — see src/app/(site)/alerts/stop/page.tsx's own header for the
 * fix (the page never mutates; a client component auto-POSTs here on
 * mount, real JS in a real browser only). Rate-limited per token value
 * (fold into the SAME neutral "not found" outcome as a genuinely unknown
 * token, so a brute-force attempt learns nothing either way) via the
 * existing checkinRateLimit.ts module and CHECKIN_RATE_LIMIT_SECRET — no new
 * secret needed.
 */
export async function stopSubscriptionByToken(db: D1Database, token: string, rateLimitSecret: string, now: Date = new Date()): Promise<StopResult> {
  const found = await findByUnsubscribeToken(db, token, rateLimitSecret, now);
  if (typeof found === "string") return found;

  await db.prepare("UPDATE alert_subscriptions SET unsubscribed_at = ? WHERE id = ?").bind(now.toISOString(), found.id).run();
  return "stopped";
}

/** The shared front half of stop and resubscribe: the per-token rate limit, then the token lookup. */
async function findByUnsubscribeToken(
  db: D1Database,
  token: string,
  rateLimitSecret: string,
  now: Date,
): Promise<{ id: number } | "not_found" | "rate_limited"> {
  const allowed = await checkAndIncrement(db, rateLimitSecret, { scope: "alert-token", id: token }, 30, now);
  if (!allowed) return "rate_limited";

  const row = await db.prepare("SELECT id FROM alert_subscriptions WHERE unsubscribe_token = ?").bind(token).first<{ id: number }>();
  return row ?? "not_found";
}

export type ResubscribeResult = "resubscribed" | "not_found" | "rate_limited";

/** The "that was a mistake" undo on /alerts/stop — clears unsubscribed_at only; does not touch confirmed_at (they already proved the address once). */
export async function resubscribeByToken(db: D1Database, token: string, rateLimitSecret: string, now: Date = new Date()): Promise<ResubscribeResult> {
  const found = await findByUnsubscribeToken(db, token, rateLimitSecret, now);
  if (typeof found === "string") return found;

  await db.prepare("UPDATE alert_subscriptions SET unsubscribed_at = NULL WHERE id = ?").bind(found.id).run();
  return "resubscribed";
}
