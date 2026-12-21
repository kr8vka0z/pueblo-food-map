"use client";

/**
 * On-map Blessing Box check-in panel (`BoxCardBody`).
 *
 * - One-tap kinds (`took`, `low`, `empty`) submit immediately; `filled` and `problem` expand an
 *   optional note form (`filled` also supports an optional photo upload). "Add a photo" opens a
 *   standalone photo picker (`checkinId: null`); images shrink client-side via `shrinkImageToJpeg`.
 * - Turnstile (`useTurnstile`, box mode): invisible key (`NEXT_PUBLIC_TURNSTILE_BOX_SITE_KEY`) with
 *   one-way fallback to the visible managed key on error or 15s timeout (timeout suspended once in
 *   fallback mode). Single-use tokens reset after every submit; taps landing before a token arrives
 *   queue in `pendingSubmit` (including chained photo upload after `filled` and needs-ask after
 *   `took`). `failQueuedSubmit` restores note/photo state on failure.
 * - ponytail: a failed "What would help you next time?" (`needsAsk`) send closes the ask without
 *   restoring selected chips; upgrade path is extending `failQueuedSubmit`'s restore pattern.
 */

import { useEffect, useRef, useState } from "react";
import Script from "next/script";
import { AlertCircle } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { getCheckinClientToken } from "@/lib/checkinClientToken";
import { shrinkImageToJpeg, UnsupportedImageError } from "@/lib/imageResize";
import ReportPhotoButton from "@/components/ReportPhotoButton";
import SuccessTick from "@/components/SuccessTick";
import { PENDING_SUBMIT_TIMEOUT_MS, useTurnstile } from "@/lib/useTurnstile";
import { NEED_KEYS, type BoxStatus, type CheckinKind, type NeedKey } from "@/lib/blessingBoxes";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { track, EVENTS } from "@/lib/analytics";

const { BOX_CHECKIN_NOTE } = FIELD_LIMITS;

const STATUS_KINDS: readonly CheckinKind[] = ["filled", "low", "empty"];
const KIND_DOT_CLASS: Partial<Record<CheckinKind, string>> = {
  filled: "bg-[var(--color-success)]",
  low: "bg-[var(--color-warning)]",
  empty: "bg-[var(--color-danger)]",
};
const KINDS_WITH_NOTE: ReadonlySet<CheckinKind> = new Set(["filled", "problem"]);
const KIND_WITH_PHOTO_ATTACH: CheckinKind = "filled";

// Shared with AdoptBoxForm and BoxAlertSignupForm.
export const PRIMARY_BTN =
  "min-h-12 flex-1 rounded-[var(--radius-md)] bg-[var(--color-sage-600)] text-[var(--color-bone-50)] " +
  "text-sm font-semibold hover:bg-[var(--color-sage-700)] disabled:opacity-60 disabled:cursor-not-allowed " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2";
export const SECONDARY_BTN =
  "min-h-12 px-4 rounded-[var(--radius-md)] border border-[var(--color-bone-300)] text-sm font-medium text-[var(--color-ink-700)] " +
  "transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  PRESS_FEEDBACK + " " +
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]";

interface BoxCheckinPanelProps {
  boxId: string;
  /**
   * `kind` was added for the map-first card rework (2026-09-18): the card
   * shows the single most recent check-in inline, and the POST response
   * body never echoes back which kind was just submitted — the caller
   * already knows it (it's what it just sent), so it's threaded through
   * here rather than re-fetched.
   */
  onCheckinSuccess: (result: { status: BoxStatus; lastFilledAt: string | null; kind: CheckinKind }) => void;
  /** Card redesign (2026-09-19): the box's current photo id, if any — renders "Report photo" beside "Report a problem" (moved down from the card's top photo slot, which now shows only the caption chip). Omit/null when there's no photo yet. */
  latestPhotoId?: number | null;
}

type SubmitState =
  | "idle"
  | "submitting"
  | "success"
  | "error"
  // Split 2026-09-17 (review correction) from one shared "rate_limited" —
  // the route now returns two distinct error codes (rate_limit_visitor vs.
  // rate_limit_box) so the copy can say WHOSE cap tripped instead of one
  // message that misdirected blame either way.
  | "rate_limited_visitor"
  | "rate_limited_box";

type PhotoSubmitState = "idle" | "submitting" | "success" | "error";

/** A queued action waiting on the next Turnstile token — see this file's own header, "Chaining onto the SAME single-widget Turnstile flow." */
type PendingSubmit =
  | { type: "checkin"; kind: CheckinKind; note: string; photoBlob: Blob | null }
  | { type: "photo"; blob: Blob; checkinId: number | null }
  | { type: "needs"; checkinId: number; needsToken: string; needs: NeedKey[]; note: string };

/** A 'took' check-in that came back with enough to open the needs ask — see this file's own header, "What would help you next time?" ask. */
interface NeedsAsk {
  checkinId: number;
  needsToken: string;
}

/**
 * The pick -> shrink -> preview -> error state machine for one photo-attach
 * slot, instantiated once per context (the standalone "Add a photo" form,
 * and the "filled" note form's own attach) so that logic exists in exactly
 * one place. Shrinking happens immediately on selection (before any
 * Turnstile/submit step) so an unsupported format surfaces right away.
 */
function usePhotoAttach() {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  function clear() {
    setBlob(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setError(null);
  }

  /** Restores a previously-selected blob (e.g. after a failed queued submit) without re-running the shrink step — the blob is already shrunk. */
  function restore(restoredBlob: Blob) {
    setBlob(restoredBlob);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(restoredBlob);
    });
  }

  async function select(file: File, locale: Locale) {
    setError(null);
    setProcessing(true);
    try {
      const shrunk = await shrinkImageToJpeg(file);
      setBlob(shrunk);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(shrunk);
      });
    } catch (err) {
      setBlob(null);
      setError(
        err instanceof UnsupportedImageError
          ? t("box.photo.unsupportedFormat", locale)
          : t("box.photo.processError", locale),
      );
    } finally {
      setProcessing(false);
    }
  }

  return { blob, previewUrl, error, processing, select, clear, restore };
}

export default function BoxCheckinPanel({ boxId, onCheckinSuccess, latestPhotoId }: BoxCheckinPanelProps) {
  const { locale } = useLocale();

  const [openKind, setOpenKind] = useState<CheckinKind | null>(null);
  const [note, setNote] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  const [lastKind, setLastKind] = useState<CheckinKind | null>(null);

  // Slice 5 — the standalone "Add a photo" form and the "filled" note
  // form's own attach are two independent instances of the same hook.
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoSubmitState, setPhotoSubmitState] = useState<PhotoSubmitState>("idle");
  const standalonePhoto = usePhotoAttach();
  const notePhoto = usePhotoAttach();

  // Needs ask (migration 0012) — see this file's own header.
  const [needsAsk, setNeedsAsk] = useState<NeedsAsk | null>(null);
  const [selectedNeeds, setSelectedNeeds] = useState<ReadonlySet<NeedKey>>(new Set());
  const [needsText, setNeedsText] = useState("");
  const [needsSubmitState, setNeedsSubmitState] = useState<"idle" | "submitting" | "success" | "error">("idle");
  // needsAsk's own heading gets focus the moment it appears — the ask
  // replaces the button grid in place, so a keyboard/screen-reader user
  // needs to be told where they landed rather than losing focus context.
  const needsHeadingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (needsAsk) needsHeadingRef.current?.focus();
  }, [needsAsk]);

  const turnstileContainerRef = useRef<HTMLDivElement>(null);
  // Box key with the managed fallback (this file's header, "Fallback to a
  // visible checkbox"); the widget lifecycle itself lives in useTurnstile.ts.
  const turnstile = useTurnstile(turnstileContainerRef, { box: true, rebuildDeadWidget: false });
  const turnstileToken = turnstile.token;

  // A tap that lands before Turnstile's invisible check resolves queues here
  // instead of being dropped or blocking the panel — see this file's own
  // header. Cleared the instant the queued submit actually fires.
  const [pendingSubmit, setPendingSubmit] = useState<PendingSubmit | null>(null);
  // Fires a queued tap the moment a token becomes available (first mount,
  // or after `expired-callback` clears a stale one and Turnstile hands back
  // a fresh one). setPendingSubmit is deferred to a microtask — same
  // react-hooks/set-state-in-effect workaround DesktopVenueWindow's own
  // position effect uses (see its own header) — calling it synchronously in
  // the effect body is a lint error (cascading-render risk), even though
  // it's cleared before the async submit call starts, not after.
  useEffect(() => {
    if (!turnstileToken || !pendingSubmit) return;
    const pending = pendingSubmit;
    queueMicrotask(() => setPendingSubmit(null));
    if (pending.type === "checkin") {
      void submitCheckin(pending.kind, pending.note, pending.photoBlob);
    } else if (pending.type === "photo") {
      void submitPhoto(pending.blob, pending.checkinId);
    } else {
      void submitNeeds(pending.checkinId, pending.needsToken, pending.needs, pending.note);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- submitCheckin/submitPhoto close over this render's turnstileToken/honeypot/boxId already; re-running per pendingSubmit/turnstileToken change (not per render) is what this effect wants.
  }, [turnstileToken, pendingSubmit]);

  // The one recovery path both queued-tap failure modes route through — see
  // this file's own header. Restores the note form for a note-kind tap
  // (filled/problem) since handleNoteSubmit already cleared the live
  // note/openKind state at queue time; there's nothing to restore for a
  // one-tap kind (took/low/empty). A queued PHOTO tap (standalone, or one
  // already detached from its checkin) has nothing to "reopen" — its own
  // form was never closed while queued (see handleSendStandalonePhoto) — so
  // it just falls back to the plain error message via photoSubmitState.
  function failQueuedSubmit(pending: PendingSubmit) {
    setPendingSubmit(null);
    if (pending.type === "checkin") {
      setSubmitState("error");
      if (KINDS_WITH_NOTE.has(pending.kind)) {
        setOpenKind(pending.kind);
        setNote(pending.note);
        if (pending.photoBlob) notePhoto.restore(pending.photoBlob);
      }
    } else if (pending.type === "photo") {
      setPhotoSubmitState("error");
    } else {
      // Needs ask — ponytail: drops the visitor's picks rather than
      // restoring the ask with them intact (see this file's own header,
      // "A failed Send ... closes the ask"). needsAsk is already null by
      // this point (cleared at queue time, same as the note form above),
      // so there's no form left open to fail into.
      setNeedsSubmitState("error");
    }
  }

  // Failure mode 1: Turnstile's error-callback fires while a tap is queued.
  // useTurnstile's widget callbacks are registered once at mount, so reading
  // pendingSubmit directly inside error-callback would close over a stale
  // (always-null) value — same reason the token-arrival effect above exists
  // instead of firing submitCheckin straight from Turnstile's own callback.
  useEffect(() => {
    if (!turnstile.error || !pendingSubmit) return;
    const queued = pendingSubmit;
    queueMicrotask(() => failQueuedSubmit(queued));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- failQueuedSubmit closes over stable setState setters + the notePhoto hook instance; re-running per turnstile.error/pendingSubmit change (not per render) is what this effect wants.
  }, [turnstile.error, pendingSubmit]);

  // Failure mode 2: the box widget never loads or never calls back at all
  // (content blocker, offline, slow network) — nothing above ever fires
  // without this. Only runs in BOX mode; suspended entirely once
  // turnstile.mode is "fallback" (dep below), since a visible checkbox
  // waiting on a real human tap has no natural time bound — see this
  // file's own header. On firing, tries switchToFallback() FIRST (the
  // "no callback at all" case is exactly the case a real visitor most needs
  // the visible widget for) and only falls through to failQueuedSubmit if
  // that swap itself couldn't happen (window.turnstile never loaded — the
  // one case a fallback widget can't be mounted either).
  useEffect(() => {
    if (!pendingSubmit || turnstile.mode === "fallback") return;
    const queued = pendingSubmit;
    const timer = setTimeout(() => {
      if (!turnstile.switchToFallback()) failQueuedSubmit(queued);
    }, PENDING_SUBMIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- switchToFallback/failQueuedSubmit only touch refs and stable setState setters (see useTurnstile.ts), so a fresh closure per render behaves identically; re-running this effect per pendingSubmit/turnstileMode change (not per render) is what it wants.
  }, [pendingSubmit, turnstile.mode]);

  async function submitCheckin(kind: CheckinKind, noteValue: string, photoBlob: Blob | null) {
    setSubmitState("submitting");
    setLastKind(kind);

    try {
      const res = await fetch(`/api/public/blessing-boxes/${boxId}/checkins`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          note: noteValue || undefined,
          website: honeypot, // honeypot field
          turnstileToken: turnstileToken ?? "",
          // Which key produced this token — the route picks its
          // verification secret off this field (TURNSTILE_SECRET_KEY for
          // "fallback", TURNSTILE_BOX_SECRET_KEY otherwise). Read via
          // currentMode() (a ref), not the `mode` state closed over by this render,
          // so a mode flip that happens between queueing and firing (the
          // exact case this whole fallback feature exists for) is never
          // sent stale.
          turnstileKey: turnstile.currentMode(),
          clientToken: getCheckinClientToken() ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        error?: string;
        status?: BoxStatus;
        lastFilledAt?: string | null;
        checkinId?: number;
        needsToken?: string;
      };

      // Reviewer fix pass (2026-09-19): the request already succeeded or
      // failed by this point — that outcome must land in state regardless
      // of what the widget does next. Every Turnstile token is single-use,
      // so it's still reset for the next possible tap (and, in BOX mode,
      // this kicks off Turnstile's own re-execution, default `execution:
      // "render"`, which is exactly what an attached photo below is
      // waiting on). useTurnstile's reset() never throws, so a broken
      // widget can't let the outer catch below reclassify a real success
      // as "error".
      turnstile.reset();

      if (data.ok) {
        void track(EVENTS.BOX_CHECKIN, { boxId, kind });
        setSubmitState("success");
        setOpenKind(null);
        setNote("");
        if (data.status) {
          onCheckinSuccess({ status: data.status, lastFilledAt: data.lastFilledAt ?? null, kind });
        }
        // A photo was attached to this check-in (slice 5, "filled" only) —
        // queue it for the NEXT token this same widget produces, rather
        // than submitting alongside the checkin itself (the token that
        // just got used is already spent). See this file's own header,
        // "Chaining onto the SAME single-widget Turnstile flow."
        if (photoBlob) {
          setPendingSubmit({ type: "photo", blob: photoBlob, checkinId: data.checkinId ?? null });
        }
        // Needs ask (migration 0012) — only 'took' ever gets asked, and
        // only when there's a real row + capability to attach picks to (see
        // this file's own header). A 'filled' checkin can carry BOTH a
        // queued photo (above) and, structurally, could never also open the
        // ask — the checkins route only mints needsToken for kind==='took'.
        if (kind === "took" && data.checkinId != null && data.needsToken) {
          setNeedsAsk({ checkinId: data.checkinId, needsToken: data.needsToken });
          setSelectedNeeds(new Set());
          setNeedsText("");
          setNeedsSubmitState("idle");
        }
      } else if (data.error === "rate_limit_visitor") {
        setSubmitState("rate_limited_visitor");
      } else if (data.error === "rate_limit_box") {
        setSubmitState("rate_limited_box");
      } else {
        setSubmitState("error");
      }
    } catch {
      setSubmitState("error");
    }
  }

  async function submitPhoto(blob: Blob, checkinId: number | null) {
    setPhotoSubmitState("submitting");
    try {
      const form = new FormData();
      form.set("photo", blob, "photo.jpg");
      if (checkinId !== null) form.set("checkinId", String(checkinId));
      form.set("website", honeypot);
      form.set("turnstileToken", turnstileToken ?? "");
      form.set("turnstileKey", turnstile.currentMode());
      const clientToken = getCheckinClientToken();
      if (clientToken) form.set("clientToken", clientToken);

      const res = await fetch(`/api/public/blessing-boxes/${boxId}/photos`, { method: "POST", body: form });

      // Single-use token: reset for the next tap (see submitCheckin).
      turnstile.reset();

      const data = (await res.json()) as { ok: boolean };
      if (data.ok) {
        void track(EVENTS.BOX_PHOTO_UPLOADED, { boxId });
        setPhotoSubmitState("success");
        setPhotoOpen(false);
        standalonePhoto.clear();
        notePhoto.clear();
      } else {
        setPhotoSubmitState("error");
      }
    } catch {
      setPhotoSubmitState("error");
    }
  }

  /** Needs ask (migration 0012) — see this file's own header. Same turnstile-reset-after-every-attempt convention as submitCheckin/submitPhoto (a token is single-use regardless of outcome). */
  async function submitNeeds(checkinId: number, needsToken: string, needs: NeedKey[], noteValue: string) {
    setNeedsSubmitState("submitting");
    try {
      const res = await fetch(`/api/public/blessing-boxes/${boxId}/needs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          checkinId,
          needsToken,
          needs,
          note: noteValue || undefined,
          website: honeypot,
          turnstileToken: turnstileToken ?? "",
          turnstileKey: turnstile.currentMode(),
          clientToken: getCheckinClientToken() ?? undefined,
        }),
      });

      // Single-use token: reset for the next tap (see submitCheckin).
      turnstile.reset();

      const data = (await res.json()) as { ok: boolean };
      if (data.ok) {
        void track(EVENTS.BOX_NEEDS_SUBMITTED, { boxId, count: needs.length, needs });
      }
      setNeedsSubmitState(data.ok ? "success" : "error");
    } catch {
      setNeedsSubmitState("error");
    }
  }

  function handleTap(kind: CheckinKind) {
    if (submitState === "submitting" || pendingSubmit || photoSubmitState === "submitting") return;
    if (KINDS_WITH_NOTE.has(kind)) {
      setOpenKind(kind);
      setNote("");
      setSubmitState("idle");
      return;
    }
    if (turnstileToken) {
      void submitCheckin(kind, "", null);
    } else {
      // No token yet (interaction-only Turnstile hasn't resolved) — queue
      // instead of submitting with an empty token or dropping the tap. The
      // effect above fires it the moment turnstileToken arrives.
      setPendingSubmit({ type: "checkin", kind, note: "", photoBlob: null });
    }
  }

  function handleNoteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!openKind) return;
    const kind = openKind;
    const noteValue = note.trim();
    const photoBlob = kind === KIND_WITH_PHOTO_ATTACH ? notePhoto.blob : null;
    setOpenKind(null);
    setNote("");
    notePhoto.clear();
    if (turnstileToken) {
      void submitCheckin(kind, noteValue, photoBlob);
    } else {
      setPendingSubmit({ type: "checkin", kind, note: noteValue, photoBlob });
    }
  }

  /** Toggles one chip in the needs ask — multi-select, per the mockup ("Tap any"). */
  function toggleNeed(key: NeedKey) {
    setSelectedNeeds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  /** Skip always just closes the ask locally — no request, nothing to save. */
  function handleNeedsSkip() {
    setNeedsAsk(null);
    setSelectedNeeds(new Set());
    setNeedsText("");
  }

  /**
   * Send with nothing picked and nothing typed behaves exactly like Skip —
   * there's nothing meaningful to save, and sending an empty payload would
   * just be a wasted round trip against the rate limit this shares with the
   * check-in itself. A real submission clears `needsAsk` immediately (the
   * ask disappears whether the request ultimately succeeds or fails — see
   * this file's own header on why a failure doesn't restore it).
   */
  function handleNeedsSend() {
    if (!needsAsk) return;
    const needs = NEED_KEYS.filter((k) => selectedNeeds.has(k));
    const noteValue = needsText.trim();
    if (needs.length === 0 && noteValue === "") {
      handleNeedsSkip();
      return;
    }
    const { checkinId, needsToken } = needsAsk;
    setNeedsAsk(null);
    setSelectedNeeds(new Set());
    setNeedsText("");
    if (turnstileToken) {
      void submitNeeds(checkinId, needsToken, needs, noteValue);
    } else {
      setPendingSubmit({ type: "needs", checkinId, needsToken, needs, note: noteValue });
    }
  }

  function handleSendStandalonePhoto() {
    if (!standalonePhoto.blob || photoSubmitState === "submitting" || pendingSubmit) return;
    setPhotoSubmitState("submitting");
    if (turnstileToken) {
      void submitPhoto(standalonePhoto.blob, null);
    } else {
      setPendingSubmit({ type: "photo", blob: standalonePhoto.blob, checkinId: null });
    }
  }

  const buttonBase =
    "min-h-12 px-3 py-2 rounded-[var(--radius-md)] text-sm font-medium text-center " +
    "transition-colors duration-150 border border-[var(--color-bone-300)] text-[var(--color-ink-700)] bg-white " +
    "hover:bg-[var(--color-sage-100)] " +
    PRESS_FEEDBACK + " " +
    "focus-visible:outline-none focus-visible:ring-2 " +
    "focus-visible:ring-[var(--color-sage-500)] disabled:opacity-60 disabled:cursor-not-allowed";

  // One action at a time: busy while an actual submit is in flight OR one is
  // queued waiting on a token (see handleTap/handleNoteSubmit above) — never
  // gated on turnstileToken alone, since that would be the old "disabled
  // until Verifying… resolves" behavior this rework removes. Includes
  // needsSubmitState (migration 0012) — a direct (non-queued) needs Send
  // never touches submitState/pendingSubmit at all, so without this the
  // just-reappeared button grid would be tappable WHILE that request is
  // still in flight.
  // Includes photoSubmitState (#894): a photo upload holds the single-use
  // token until it answers, so a status tap meanwhile re-sent a spent token.
  const busy =
    submitState === "submitting" ||
    pendingSubmit !== null ||
    needsSubmitState === "submitting" ||
    photoSubmitState === "submitting";
  // Which single button (if any) shows the "Sending…" label — either the
  // tap actually in flight, or the one queued waiting on a token.
  const needsBusy = needsSubmitState === "submitting" || pendingSubmit?.type === "needs";
  const busyKind = pendingSubmit?.type === "checkin" ? pendingSubmit.kind : submitState === "submitting" ? lastKind : null;

  return (
    <section aria-labelledby="box-checkin-heading" className="space-y-3">
      <Script
        src="https://challenges.cloudflare.com/turnstile/v0/api.js"
        strategy="afterInteractive"
        onLoad={turnstile.mount}
      />
      {/* Card redesign (2026-09-19): display-font question heading, matching the mockup — was a small uppercase label. */}
      <h2
        id="box-checkin-heading"
        className="text-lg font-semibold text-[var(--color-ink-900)]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {t("box.checkin.heading", locale)}
      </h2>

      <div role="status" aria-live="polite">
        {submitState === "success" && lastKind && (
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--color-success)]">
            <SuccessTick size={20} />
            <span>{t(`box.checkin.success.${lastKind}`, locale)}</span>
          </p>
        )}
      </div>
      {submitState === "error" && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-[var(--color-danger)]">
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("box.checkin.error", locale)}</span>
        </p>
      )}
      {submitState === "rate_limited_visitor" && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-[var(--color-danger)]">
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("box.checkin.error.rateLimitVisitor", locale)}</span>
        </p>
      )}
      {submitState === "rate_limited_box" && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-[var(--color-danger)]">
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("box.checkin.error.rateLimitBox", locale)}</span>
        </p>
      )}
      {turnstile.error && (
        <p role="alert" className="flex items-start gap-1 text-xs text-[var(--color-danger)]">
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("form.turnstile.error", locale)}</span>
        </p>
      )}

      {/* Persistent (not inside `photoOpen &&`) — a successful standalone
          send closes that form immediately (matching the checkin note
          form's own auto-close), so the confirmation must live somewhere
          that survives the close, same reasoning the checkin success
          message above lives outside `openKind &&`. */}
      <div role="status" aria-live="polite">
        {photoSubmitState === "success" && (
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--color-success)]">
            <SuccessTick size={20} />
            <span>{t("box.photo.success", locale)}</span>
          </p>
        )}
      </div>
      {photoSubmitState === "error" && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-[var(--color-danger)]">
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("box.photo.error", locale)}</span>
        </p>
      )}

      {/* The needs ask replaces the three button groups below IN PLACE
          (task spec: "the check-in buttons are replaced IN PLACE") — never
          rendered alongside them. */}
      {!needsAsk && (
        <>
          {/* Status trio — colored dot above the label (mockup's ".tri").
              data-tour: the guided tour points at the trio + "took" (#159). */}
          <div data-tour="box-checkin-choices" className="grid grid-cols-3 gap-2">
            {STATUS_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={buttonBase}
                disabled={busy}
                aria-disabled={busy}
                onClick={() => handleTap(kind)}
              >
                <i aria-hidden className={`block w-2 h-2 rounded-full mx-auto mb-1 ${KIND_DOT_CLASS[kind]}`} />
                {kind === busyKind ? t("box.checkin.submitting", locale) : t(`box.checkin.${kind}`, locale)}
              </button>
            ))}
          </div>

          {/* Second row — "took" (most common action) + "Add a photo". */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-tour="box-checkin-choices"
              className={buttonBase}
              disabled={busy}
              aria-disabled={busy}
              onClick={() => handleTap("took")}
            >
              {busyKind === "took" ? t("box.checkin.submitting", locale) : t("box.checkin.took", locale)}
            </button>
            {/* Slice 5 — opens the standalone photo form below rather than submitting anything itself. */}
            <button
              type="button"
              data-tour="box-photo"
              className={buttonBase}
              disabled={busy}
              aria-disabled={busy}
              aria-expanded={photoOpen}
              onClick={() => {
                setPhotoOpen((open) => !open);
                setPhotoSubmitState("idle");
              }}
            >
              {t("box.photo.addButton", locale)}
            </button>
          </div>
        </>
      )}

      {/* Turnstile fallback hint + widget container (#669) — moved to sit
          directly under the check-in buttons it unlocks, above the
          quiet-links row below, instead of several rows away where the
          "Tap the box below…" hint used to point at nothing nearby. This
          block is UNCONDITIONAL (not nested inside `!needsAsk &&` above or
          the quiet-links block below) — the container div must never
          unmount while this component is mounted, or the imperatively
          rendered Turnstile iframe is orphaned and the widget breaks (same
          reasoning as AdoptBoxForm.tsx's own "OUTSIDE the form" comment).
          Its FIXED position in this children list (a stable array index
          across every render, regardless of `needsAsk` toggling `!needsAsk &&`
          above and below between `false` and an element) is what keeps it
          from being remounted. */}
      {turnstile.mode === "fallback" && !turnstileToken && !turnstile.error && (
        <p className="text-xs text-[var(--color-ink-700)]">{t("box.checkin.turnstileFallbackPrompt", locale)}</p>
      )}
      <div ref={turnstileContainerRef} data-testid="turnstile-widget" />

      {!needsAsk && (
        /* Quiet text links — "Report a problem" (was a grid button; same
           behavior, tap opens the same note form via handleTap below) beside
           "Report photo" when the box has a current photo. */
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <button
            type="button"
            disabled={busy}
            aria-disabled={busy}
            onClick={() => handleTap("problem")}
            className="relative before:absolute before:inset-x-0 before:-inset-y-0.5 inline-flex min-h-[44px] items-center text-xs font-medium text-[var(--color-sage-700)] underline underline-offset-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          >
            {busyKind === "problem" ? t("box.checkin.submitting", locale) : t("box.checkin.problem", locale)}
          </button>
          {latestPhotoId != null && <ReportPhotoButton photoId={latestPhotoId} locale={locale} />}
        </div>
      )}

      {/* "What would help you next time?" ask (migration 0012) — see this
          file's own header. */}
      {needsAsk && (
        <div className="space-y-3">
          <div>
            <h3
              ref={needsHeadingRef}
              tabIndex={-1}
              className="text-lg font-semibold text-[var(--color-ink-900)] focus:outline-none"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {t("box.needs.heading", locale)}
            </h3>
            <p className="text-sm text-[var(--color-ink-500)]">{t("box.needs.sub", locale)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {NEED_KEYS.map((key) => {
              const selected = selectedNeeds.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  disabled={needsBusy}
                  onClick={() => toggleNeed(key)}
                  className={
                    "min-h-12 rounded-full border px-3.5 text-sm font-medium transition-colors duration-150 " +
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] " +
                    "disabled:opacity-60 disabled:cursor-not-allowed " +
                    (selected
                      ? "border-[var(--color-sage-600)] bg-[var(--color-sage-600)] text-[var(--color-bone-50)]"
                      : "border-[var(--color-bone-300)] bg-white text-[var(--color-ink-700)] hover:bg-[var(--color-sage-100)]")
                  }
                >
                  {t(`box.needs.${key}`, locale)}
                </button>
              );
            })}
          </div>
          <div>
            <label htmlFor="box-needs-other" className="block text-xs font-medium text-[var(--color-ink-700)]">
              {t("box.needs.otherLabel", locale)}
            </label>
            <input
              id="box-needs-other"
              type="text"
              value={needsText}
              onChange={(e) => setNeedsText(e.target.value)}
              maxLength={BOX_CHECKIN_NOTE}
              disabled={needsBusy}
              className={
                "mt-1 w-full min-h-12 rounded-[var(--radius-md)] border border-[var(--color-ink-400)] px-3 py-2 " +
                "text-base md:text-sm text-[var(--color-ink-900)] bg-white " +
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
              }
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleNeedsSend}
              disabled={needsBusy}
              aria-disabled={needsBusy}
              className={PRIMARY_BTN}
            >
              {needsBusy
                ? t("box.checkin.submitting", locale)
                : t("box.needs.send", locale)}
            </button>
            <button
              type="button"
              onClick={handleNeedsSkip}
              className={SECONDARY_BTN}
            >
              {t("box.needs.skip", locale)}
            </button>
          </div>
        </div>
      )}

      {/* Persistent (not inside `needsAsk &&`) — the ask disappears the
          instant Send/Skip is tapped (handleNeedsSend/handleNeedsSkip both
          clear needsAsk immediately), so the confirmation must live
          somewhere that survives the close, same reasoning the checkin/
          photo success messages above live outside their own forms'
          conditionals. */}
      <div role="status" aria-live="polite">
        {needsSubmitState === "success" && (
          <p className="flex items-center gap-2 text-sm font-medium text-[var(--color-success)]">
            <SuccessTick size={20} />
            <span>{t("box.needs.success", locale)}</span>
          </p>
        )}
      </div>
      {needsSubmitState === "error" && (
        <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-[var(--color-danger)]">
          <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{t("box.checkin.error", locale)}</span>
        </p>
      )}

      {openKind && (
        <form onSubmit={handleNoteSubmit} className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-bone-200)] p-3">
          <label htmlFor="box-checkin-note" className="block text-xs font-medium text-[var(--color-ink-700)]">
            {t("box.checkin.noteLabel", locale)}
          </label>
          <textarea
            id="box-checkin-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={BOX_CHECKIN_NOTE}
            placeholder={t(`box.checkin.notePlaceholder.${openKind}`, locale)}
            className={
              "w-full rounded-[var(--radius-md)] border border-[var(--color-ink-400)] px-3 py-2 " +
              "text-base md:text-sm text-[var(--color-ink-900)] bg-white resize-y " +
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
            }
          />
          {openKind === KIND_WITH_PHOTO_ATTACH && (
            <PhotoPickerField
              idPrefix="box-checkin-note-photo"
              label={t("box.photo.attachLabel", locale)}
              attach={notePhoto}
              locale={locale}
            />
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              aria-disabled={busy}
              className={PRIMARY_BTN}
            >
              {submitState === "submitting" ? t("box.checkin.submitting", locale) : t("box.checkin.submit", locale)}
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenKind(null);
                notePhoto.clear();
              }}
              className={SECONDARY_BTN}
            >
              {t("box.checkin.cancel", locale)}
            </button>
          </div>
        </form>
      )}

      {photoOpen && (
        <div className="space-y-2 rounded-[var(--radius-md)] border border-[var(--color-bone-200)] p-3">
          <PhotoPickerField
            idPrefix="box-photo-standalone"
            label={t("box.photo.chooseLabel", locale)}
            attach={standalonePhoto}
            locale={locale}
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSendStandalonePhoto}
              disabled={!standalonePhoto.blob || busy}
              aria-disabled={!standalonePhoto.blob || busy}
              className={PRIMARY_BTN}
            >
              {photoSubmitState === "submitting" ? t("box.photo.sending", locale) : t("box.photo.send", locale)}
            </button>
            <button
              type="button"
              onClick={() => {
                setPhotoOpen(false);
                standalonePhoto.clear();
                // An upload already sent keeps "submitting" (#894): resetting it
                // would free the status buttons while the token is still in use.
                setPhotoSubmitState((s) => (s === "submitting" ? s : "idle"));
              }}
              className={SECONDARY_BTN}
            >
              {t("box.checkin.cancel", locale)}
            </button>
          </div>
        </div>
      )}

      {/* Honeypot — visually hidden from real users, same convention as ReportForm.tsx */}
      <div aria-hidden="true" className="hidden">
        <label htmlFor="box-checkin-website">Website</label>
        <input
          id="box-checkin-website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>
    </section>
  );
}

// ─── Shared photo-picker UI (slice 5) ──────────────────────────────────────

/**
 * The file-input + preview + inline-error block shared by the standalone
 * "Add a photo" form and the "filled" note form's own attach — reads/writes
 * through a `usePhotoAttach()` instance the caller owns, so this is purely
 * presentational. `accept="image/*"` deliberately omits `capture` — with it
 * set, iOS forces camera-only and a visitor can't pick an existing photo
 * from their library (spec's own instruction).
 */
function PhotoPickerField({
  idPrefix,
  label,
  attach,
  locale,
}: {
  idPrefix: string;
  label: string;
  attach: ReturnType<typeof usePhotoAttach>;
  locale: Locale;
}) {
  const inputId = `${idPrefix}-input`;
  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="block text-xs font-medium text-[var(--color-ink-700)]">
        {label}
      </label>
      <input
        id={inputId}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow re-selecting the same file after a clear
          if (file) void attach.select(file, locale);
        }}
        className="block w-full text-sm text-[var(--color-ink-700)] file:mr-3 file:rounded-[var(--radius-md)] file:border file:border-[var(--color-bone-300)] file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-[var(--color-ink-700)] hover:file:bg-[var(--color-bone-100)]"
      />
      {attach.processing && <p className="text-xs text-[var(--color-ink-500)]">{t("box.photo.processing", locale)}</p>}
      {attach.error && (
        <p role="alert" className="flex items-start gap-1 text-xs text-[var(--color-danger)]">
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
          <span>{attach.error}</span>
        </p>
      )}
      {attach.previewUrl && (
        <div className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview URL, not a build-time/remote asset next/image can optimize */}
          <img
            src={attach.previewUrl}
            alt={t("box.photo.previewAlt", locale)}
            className="h-20 w-20 rounded-[var(--radius-md)] border border-[var(--color-bone-200)] object-cover"
          />
          <button
            type="button"
            onClick={attach.clear}
            className="inline-flex min-h-12 items-center px-2 text-xs font-medium text-[var(--color-sage-700)] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          >
            {t("box.photo.remove", locale)}
          </button>
        </div>
      )}
      <p className="text-xs text-[var(--color-ink-500)]">{t("box.photo.disclosure", locale)}</p>
    </div>
  );
}
