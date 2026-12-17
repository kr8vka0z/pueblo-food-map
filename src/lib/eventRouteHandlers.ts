/**
 * eventRouteHandlers.ts — shared event mutation, flyer, translation, and
 * geocode handlers used by BOTH the browser admin routes (/api/admin/events/*,
 * /api/admin/geocode) and the scoped token-authenticated Events API
 * (/api/agent/events/*, /api/agent/geocode).
 *
 * WHY shared: both surfaces must enforce the exact same validation
 * (adminEventValidation.ts), Pueblo-time conversion, optimistic concurrency
 * (expectedUpdatedAt -> 409), atomic D1 batch + WHERE EXISTS-gated audit_log,
 * R2 flyer byte inspection / cleanup, and edge-cache purge. Auth stays in each
 * route handler BEFORE any function here is called.
 */

import { NextResponse, type NextRequest } from "next/server";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import type { AdminDbAccess } from "@/lib/adminDb";
import {
  EVENT_AUDIT_INSERT_SQL,
  EVENT_INSERT_COLUMNS,
  EVENT_INSERT_PLACEHOLDERS,
  eventColumnsFrom,
  eventConflictResponse,
  eventInsertValues,
  nextTimestamp,
  purgeEventsFeed,
} from "@/lib/adminEvents";
import { validateEventPayload, type EventStatus } from "@/lib/adminEventValidation";
import { loadEvent } from "@/lib/adminEventReads";
import { publicFlyerOf, type EventRow } from "@/lib/events";
import { convertToDraft, loadPendingEventSubmission, submissionGoneResponse } from "@/lib/eventSubmissions";
import { flyerKey, inspectFlyer, MAX_FLYER_BYTES } from "@/lib/eventFlyers";
import { suggestSpanish, TranslateError, validateTranslateRequest } from "@/lib/eventTranslate";
import { geocodeAddress } from "@/lib/censusGeocode";

const INSERT_EVENT_SQL = `INSERT INTO events (${EVENT_INSERT_COLUMNS}) VALUES (${EVENT_INSERT_PLACEHOLDERS})`;

const UPDATE_EVENT_SQL = `UPDATE events SET name = ?, name_es = ?, host = ?, host_es = ?, description = ?, description_es = ?,
    what_to_bring = ?, what_to_bring_es = ?, cancel_note = ?, cancel_note_es = ?, starts_at = ?, ends_at = ?,
    lat = ?, lng = ?, address = ?, venue_id = ?, venue_name = ?, link_url = ?, link_label = ?, link_label_custom = ?,
    link_label_custom_es = ?, status = ?, published_at = ?, updated_by = ?, updated_at = ?
  WHERE id = ? AND updated_at = ?`;

const UPDATE_FLYER_SQL = `UPDATE events SET flyer_key = ?, flyer_width = ?, flyer_height = ?, flyer_alt = ?, flyer_alt_es = ?,
    updated_by = ?, updated_at = ? WHERE id = ? AND updated_at = ?`;

const MAX_ALT_CHARS = 200;
/** Room for the multipart framing and the two alt fields on top of the file. */
const MAX_FLYER_REQUEST_BYTES = MAX_FLYER_BYTES + 64 * 1024;

type EditAction = "save" | "publish" | "cancel";

/** The status an action leads to, or null when the lifecycle doesn't allow it from `from`. */
function nextStatus(action: EditAction, from: EventStatus): EventStatus | null {
  if (action === "save") return from;
  if (action === "publish") return from === "draft" || from === "published" ? "published" : null;
  return from === "published" ? "cancelled" : null;
}

export async function handleCreateEvent(
  req: NextRequest,
  access: AdminDbAccess,
  options: { allowSubmissionId: boolean },
): Promise<Response> {
  const { db, identity } = access;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }

  const raw = options.allowSubmissionId ? (body as { submission_id?: unknown } | null)?.submission_id : null;
  const submissionId = typeof raw === "string" && raw ? raw : null;
  // From a public submission: a draft only, never published on creation.
  const validation = validateEventPayload(body, submissionId ? (["save_draft"] as const) : (["save_draft", "publish"] as const));
  if (!validation.ok) {
    return NextResponse.json({ ok: false, errors: validation.errors }, { status: 422 });
  }
  const { fields, action } = validation;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const status = action === "publish" ? "published" : "draft";
  const publishedAt = action === "publish" ? now : null;

  const row: EventRow = {
    id,
    // A brand-new event has nothing to cancel; ignore any cancel note sent.
    ...eventColumnsFrom(fields, null, null),
    flyer_key: null,
    status,
    created_at: now,
    created_by: identity.email,
    updated_at: now,
    updated_by: identity.email,
    published_at: publishedAt,
  };

  if (submissionId) {
    const sub = await loadPendingEventSubmission(db, submissionId);
    const failed = sub ? await convertToDraft(db, identity, sub, row) : submissionGoneResponse();
    if (failed) return failed;
    return NextResponse.json({ ok: true, id, updated_at: now, status }, { status: 201 });
  }

  const insertEvent = db
    .prepare(INSERT_EVENT_SQL)
    .bind(...eventInsertValues(row));
  const insertAudit = db
    .prepare(EVENT_AUDIT_INSERT_SQL)
    .bind(identity.email, id, "create", null, JSON.stringify(row), now, identity.sessionId ?? null, id, now);

  try {
    await db.batch([insertEvent, insertAudit]);
  } catch {
    // e.g. the events migration hasn't been applied to this environment yet.
    return NextResponse.json({ ok: false, error: "write_failed", message: "The event was not saved. Try again." }, { status: 500 });
  }

  await purgeEventsFeed(req, id);
  return NextResponse.json({ ok: true, id, updated_at: now, status }, { status: 201 });
}

export async function handlePatchEvent(
  req: NextRequest,
  access: AdminDbAccess,
  id: string,
): Promise<Response> {
  const { db, identity } = access;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }

  const validation = validateEventPayload(body, ["save", "publish", "cancel"] as const);
  if (!validation.ok) {
    return NextResponse.json({ ok: false, errors: validation.errors }, { status: 422 });
  }
  const { fields, action } = validation;

  // Unlike the venue route (which logs and falls back), the precondition is
  // mandatory here: a client that omits it would silently skip the 409 check.
  const expectedUpdatedAt = (body as { expectedUpdatedAt?: unknown }).expectedUpdatedAt;
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) {
    return NextResponse.json({ ok: false, errors: { _form: "expectedUpdatedAt is required." } }, { status: 422 });
  }

  const existing = await loadEvent(db, id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  if (existing.status === "archived") {
    return NextResponse.json(
      { ok: false, error: "archived", message: "This event is archived and can't be edited." },
      { status: 409 },
    );
  }
  const status = nextStatus(action, existing.status);
  if (status === null) {
    return NextResponse.json(
      {
        ok: false,
        error: "bad_state",
        message:
          action === "cancel"
            ? "Only a published event can be cancelled."
            : "This event can't be published from its current state.",
      },
      { status: 409 },
    );
  }

  const now = nextTimestamp(existing.updated_at);
  // The note belongs to cancelling (or editing an already-cancelled event, whose form shows it);
  // every other save leaves it alone.
  const noteFromForm = action === "cancel" || existing.status === "cancelled";
  const after: EventRow = {
    ...existing,
    ...eventColumnsFrom(
      fields,
      noteFromForm ? fields.cancelNote : existing.cancel_note,
      noteFromForm ? fields.cancelNoteEs : existing.cancel_note_es,
    ),
    status,
    published_at: existing.status !== "published" && status === "published" ? now : existing.published_at,
    updated_by: identity.email,
    updated_at: now,
  };

  const updateEvent = db
    .prepare(UPDATE_EVENT_SQL)
    .bind(
      after.name, after.name_es, after.host, after.host_es, after.description, after.description_es,
      after.what_to_bring, after.what_to_bring_es, after.cancel_note, after.cancel_note_es, after.starts_at,
      after.ends_at, after.lat, after.lng, after.address, after.venue_id, after.venue_name, after.link_url,
      after.link_label, after.link_label_custom, after.link_label_custom_es, after.status,
      after.published_at, after.updated_by, after.updated_at, id, expectedUpdatedAt,
    );
  const auditAction = existing.status === "draft" && status === "published" ? "publish" : "update";
  const insertAudit = db
    .prepare(EVENT_AUDIT_INSERT_SQL)
    .bind(
      identity.email, id, auditAction, JSON.stringify(existing), JSON.stringify(after), now,
      identity.sessionId ?? null, id, now,
    );

  // updateEvent MUST stay statement index 0 — the 409 check reads results[0].
  const results = await db.batch([updateEvent, insertAudit]).catch(() => null);
  if (results === null) {
    return NextResponse.json({ ok: false, error: "write_failed", message: "The event was not saved. Try again." }, { status: 500 });
  }
  if (results[0].meta.changes === 0) return eventConflictResponse();

  await purgeEventsFeed(req, id);
  return NextResponse.json({ ok: true, id, status, updated_at: now });
}

async function readExpectedUpdatedAt(req: NextRequest): Promise<string | null> {
  try {
    const raw = ((await req.json()) as { expectedUpdatedAt?: unknown })?.expectedUpdatedAt;
    return typeof raw === "string" && raw ? raw : null;
  } catch {
    return null; // no body / not JSON: the bodyless call shape
  }
}

export async function handleArchiveEvent(
  req: NextRequest,
  access: AdminDbAccess,
  id: string,
): Promise<Response> {
  const { db, identity } = access;

  const existing = await loadEvent(db, id);
  if (!existing) {
    return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
  }
  if (existing.status === "archived") {
    return NextResponse.json({ ok: false, error: "archived", message: "This event is already archived." }, { status: 409 });
  }

  const expectedUpdatedAt = (await readExpectedUpdatedAt(req)) ?? existing.updated_at;
  const now = nextTimestamp(existing.updated_at);
  const after: EventRow = { ...existing, status: "archived", updated_by: identity.email, updated_at: now };

  const archiveEvent = db
    .prepare("UPDATE events SET status = 'archived', updated_by = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
    .bind(identity.email, now, id, expectedUpdatedAt);
  const insertAudit = db
    .prepare(EVENT_AUDIT_INSERT_SQL)
    .bind(identity.email, id, "archive", JSON.stringify(existing), JSON.stringify(after), now, identity.sessionId ?? null, id, now);

  const results = await db.batch([archiveEvent, insertAudit]).catch(() => null);
  if (results === null) {
    return NextResponse.json({ ok: false, error: "write_failed", message: "The event was not archived. Try again." }, { status: 500 });
  }
  if (results[0].meta.changes === 0) return eventConflictResponse();

  await purgeEventsFeed(req, id);
  return NextResponse.json({ ok: true, id, status: "archived", updated_at: now });
}

function flyerFail(status: number, error: string, message: string, errors?: Record<string, string>): NextResponse {
  return NextResponse.json({ ok: false, error, message, ...(errors ? { errors } : {}) }, { status });
}

/** Trimmed text or null; anything over the cap is reported rather than silently cut. */
function altText(value: FormDataEntryValue | null, key: string, errors: Record<string, string>): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (t.length > MAX_ALT_CHARS) errors[key] = `Must be ${MAX_ALT_CHARS} characters or fewer.`;
  return t || null;
}

const archivedFlyerResponse = () => flyerFail(409, "archived", "This event is archived and can't be edited.");

async function flyerBucket(): Promise<R2Bucket> {
  const { env } = await getCloudflareContext({ async: true });
  return env.EVENT_FLYERS;
}

async function deleteQuietly(r2: R2Bucket, key: string | null): Promise<void> {
  if (!key) return;
  try {
    await r2.delete(key);
  } catch {
    // An unreferenced leftover is harmless; the event row is already correct.
  }
}

interface FlyerFields {
  flyer_key: string | null;
  flyer_width: number | null;
  flyer_height: number | null;
  flyer_alt: string | null;
  flyer_alt_es: string | null;
}

async function commitFlyer(
  req: NextRequest,
  access: AdminDbAccess,
  r2: R2Bucket,
  existing: EventRow,
  next: FlyerFields,
  uploaded: string | null,
  expectedUpdatedAt: string,
): Promise<NextResponse> {
  const { db, identity } = access;
  const now = nextTimestamp(existing.updated_at);
  const after = { ...existing, ...next, updated_by: identity.email, updated_at: now };
  const update = db
    .prepare(UPDATE_FLYER_SQL)
    .bind(next.flyer_key, next.flyer_width, next.flyer_height, next.flyer_alt, next.flyer_alt_es, identity.email, now, existing.id, expectedUpdatedAt);
  const audit = db
    .prepare(EVENT_AUDIT_INSERT_SQL)
    .bind(identity.email, existing.id, "update", JSON.stringify(existing), JSON.stringify(after), now, identity.sessionId ?? null, existing.id, now);

  // update MUST stay statement index 0 — the 409 check reads results[0].
  let results: Awaited<ReturnType<typeof db.batch>>;
  try {
    results = await db.batch([update, audit]);
  } catch (err) {
    await deleteQuietly(r2, uploaded);
    throw err;
  }
  if (results[0].meta.changes === 0) {
    await deleteQuietly(r2, uploaded);
    return eventConflictResponse();
  }
  // The row now points at the new key (or none): the old object is garbage.
  if (existing.flyer_key && existing.flyer_key !== next.flyer_key) await deleteQuietly(r2, existing.flyer_key);
  await purgeEventsFeed(req, existing.id);
  return NextResponse.json({ ok: true, updated_at: now, flyer: publicFlyerOf(next) });
}

export async function handleUploadEventFlyer(
  req: NextRequest,
  access: AdminDbAccess,
  id: string,
): Promise<Response> {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return flyerFail(400, "bad_request", "Bad request");
  }
  // Refuse an oversized or length-less body before buffering it (same gate as the public photo route).
  const length = Number(req.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0) return flyerFail(411, "content_length_required", "Bad request");
  if (length > MAX_FLYER_REQUEST_BYTES) {
    return flyerFail(413, "flyer_too_large", "That image is too large.", { flyer: "That image is too large. Choose a smaller one." });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return flyerFail(400, "bad_request", "Bad request");
  }

  const expectedUpdatedAt = form.get("expectedUpdatedAt");
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) {
    return flyerFail(422, "invalid", "expectedUpdatedAt is required.", { _form: "expectedUpdatedAt is required." });
  }
  const errors: Record<string, string> = {};
  const alt = altText(form.get("alt"), "flyer_alt", errors);
  const altEs = altText(form.get("alt_es"), "flyer_alt_es", errors);
  if (Object.keys(errors).length > 0) return flyerFail(422, "invalid", "Check the alt text.", errors);

  const existing = await loadEvent(access.db, id);
  if (!existing) return flyerFail(404, "not_found", "Not found");
  if (existing.status === "archived") return archivedFlyerResponse();
  // A stale write must not even store an object. The batch below still decides
  // real races (a save landing between this read and the write).
  if (existing.updated_at !== expectedUpdatedAt) return eventConflictResponse();

  const file = form.get("flyer");
  const r2 = await flyerBucket();

  // Alt text only — keep the stored file.
  if (!(file instanceof Blob) || file.size === 0) {
    if (!existing.flyer_key) {
      return flyerFail(422, "invalid", "Choose an image.", { flyer: "Choose an image." });
    }
    return commitFlyer(
      req, access, r2, existing,
      { flyer_key: existing.flyer_key, flyer_width: existing.flyer_width ?? null, flyer_height: existing.flyer_height ?? null, flyer_alt: alt, flyer_alt_es: altEs },
      null, expectedUpdatedAt,
    );
  }

  if (file.size > MAX_FLYER_BYTES) {
    return flyerFail(413, "flyer_too_large", "That image is too large.", { flyer: "That image is too large. Choose a smaller one." });
  }
  const inspected = inspectFlyer(await file.arrayBuffer());
  if (!inspected) {
    return flyerFail(422, "unsupported_image", "That file isn't a supported image.", { flyer: "That file isn't a JPEG image. (The form converts JPEG, PNG and WebP for you.)" });
  }

  const key = flyerKey(existing.id, inspected.ext);
  try {
    await r2.put(key, inspected.bytes, { httpMetadata: { contentType: inspected.type } });
  } catch {
    return flyerFail(502, "upload_failed", "The image could not be saved. Try again.", { flyer: "The upload failed. Try again." });
  }
  return commitFlyer(
    req, access, r2, existing,
    { flyer_key: key, flyer_width: inspected.width, flyer_height: inspected.height, flyer_alt: alt, flyer_alt_es: altEs },
    key, expectedUpdatedAt,
  );
}

export async function handleDeleteEventFlyer(
  req: NextRequest,
  access: AdminDbAccess,
  id: string,
): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return flyerFail(400, "bad_request", "Bad request");
  }
  const expectedUpdatedAt = (body as { expectedUpdatedAt?: unknown } | null)?.expectedUpdatedAt;
  if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) {
    return flyerFail(422, "invalid", "expectedUpdatedAt is required.", { _form: "expectedUpdatedAt is required." });
  }

  const existing = await loadEvent(access.db, id);
  if (!existing) return flyerFail(404, "not_found", "Not found");
  if (existing.status === "archived") return archivedFlyerResponse();
  if (!existing.flyer_key) return flyerFail(404, "no_flyer", "This event has no flyer.");

  return commitFlyer(
    req, access, await flyerBucket(), existing,
    { flyer_key: null, flyer_width: null, flyer_height: null, flyer_alt: null, flyer_alt_es: null },
    null, expectedUpdatedAt,
  );
}

export async function handleTranslateEvent(req: NextRequest): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }
  const validation = validateTranslateRequest(body);
  if (!validation.ok) {
    return NextResponse.json({ ok: false, errors: validation.errors }, { status: 422 });
  }

  try {
    const { env } = await getCloudflareContext({ async: true });
    const suggestions = await suggestSpanish(env.AI, validation.fields);
    return NextResponse.json({ ok: true, suggestions });
  } catch (err) {
    const unavailable = err instanceof TranslateError && err.code === "unavailable";
    return NextResponse.json(
      { ok: false, error: unavailable ? "unavailable" : "translate_failed", message: "The Spanish suggestion could not be made." },
      { status: unavailable ? 503 : 502 },
    );
  }
}

export async function handleGeocode(req: NextRequest): Promise<Response> {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (!q) {
    return NextResponse.json({ error: "Query parameter 'q' is required." }, { status: 400 });
  }

  try {
    return NextResponse.json({ matches: await geocodeAddress(q) });
  } catch {
    return NextResponse.json({ error: "Geocoder request failed." }, { status: 502 });
  }
}
