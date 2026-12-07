/**
 * POST /feedback/submit
 *
 * Handles general feedback submissions from FeedbackForm:
 *   1. Validate Content-Type + JSON shape.
 *   2. Cloudflare Turnstile token verification (rejects bots before further processing).
 *   3. Honeypot check (spam bots fill hidden fields; legit users don't).
 *   4. D1-backed rate limit (#587): 5/hour per IP AND a site-wide cap per
 *      hour, both via src/lib/formRateLimit.ts's checkFormRateLimit — see
 *      that file's header for why (the old in-process Map was per-isolate
 *      and rarely actually applied on Workers). Unlike report/suggest, this
 *      route has no other D1 use (no public_submissions row for feedback),
 *      so this is the ONLY reason it now needs the ADMIN_DB binding.
 *   5. Server-side field validation (mirrors client validation).
 *   6. Send email via Resend to feedback@pueblofoodmap.com.
 *   7. Return JSON {ok: true} or {ok: false, error: string}.
 *
 * PII policy: IP addresses are used only for rate-limiting and are never
 * logged or persisted. The required contact email is forwarded to Resend as
 * part of the email body and is NOT logged by this handler.
 */

import { NextRequest, NextResponse } from "next/server";
import { FEEDBACK_TYPES, type FeedbackTypeKey } from "@/lib/feedbackTypes";
import { isValidEmail, normalizeLineBreaks, stripLineBreaks } from "@/lib/email";
import { checkFormRateLimit } from "@/lib/formRateLimit";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { logFormFailure } from "@/lib/logger";
import { dispatchServerEvent, SERVER_EVENTS } from "@/lib/posthogServerEvent";
import { parsePublicPost } from "@/lib/publicRequest";
import { sendResendEmail } from "@/lib/emailSend";

// ─── Email sender ─────────────────────────────────────────────────────────────

async function sendFeedbackEmail(payload: {
  feedbackType: FeedbackTypeKey;
  message: string;
  contactEmail: string;
}): Promise<void> {
  const typeLabel =
    FEEDBACK_TYPES[payload.feedbackType] ?? payload.feedbackType;

  const lines: string[] = [
    `Type: ${typeLabel}`,
    ``,
    `Message:`,
    payload.message,
  ];

  lines.push(``);
  lines.push(`Submitter contact: ${payload.contactEmail}`);

  const emailBody = lines.join("\n");

  await sendResendEmail({ to: "feedback@pueblofoodmap.com", subject: `[PFM Feedback] ${typeLabel}`, text: emailBody });
}

// ─── Validation ───────────────────────────────────────────────────────────────

interface SubmitPayload {
  feedbackType: string;
  message: string;
  contactEmail: string;
  /** Honeypot — must be empty string or absent */
  website?: string;
  /** Cloudflare Turnstile response token from the client widget */
  turnstileToken?: string;
}

function validate(body: SubmitPayload): string | null {
  if (!body.feedbackType || !(body.feedbackType in FEEDBACK_TYPES)) {
    return "Invalid feedback type";
  }
  if (!body.message || typeof body.message !== "string" || !body.message.trim()) {
    return "Missing message";
  }
  if (body.message.length > FIELD_LIMITS.FEEDBACK_MESSAGE) {
    return `Message must be ${FIELD_LIMITS.FEEDBACK_MESSAGE} characters or fewer`;
  }
  if (!body.contactEmail || typeof body.contactEmail !== "string" || !body.contactEmail.trim()) {
    return "Missing email";
  }
  if (body.contactEmail.length > FIELD_LIMITS.EMAIL) {
    return "Email address too long";
  }
  if (!isValidEmail(body.contactEmail)) {
    return "Invalid email format";
  }
  return null; // valid
}

// ─── Route handler ────────────────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Content-Type, JSON, Turnstile, honeypot, D1 and the rate-limit secret —
  // shared with the box routes (src/lib/publicRequest.ts).
  const pre = await parsePublicPost<SubmitPayload>(req, "feedback", "managed");
  if (pre instanceof NextResponse) return pre;
  const { body, ip, db, rateLimitSecret } = pre;

  if (!(await checkFormRateLimit(db, rateLimitSecret, "feedback", ip))) {
    return NextResponse.json(
      { ok: false, error: "rate_limit" },
      { status: 429 },
    );
  }

  // Server-side validation
  const validationError = validate(body);
  if (validationError) {
    return NextResponse.json(
      { ok: false, error: validationError },
      { status: 422 },
    );
  }

  // Send email — no PII logging; contact email goes only to Resend
  try {
    await sendFeedbackEmail({
      feedbackType: body.feedbackType as FeedbackTypeKey,
      message: normalizeLineBreaks(body.message.trim()),
      contactEmail: stripLineBreaks(body.contactEmail.trim()),
    });
  } catch (err) {
    // Structured log: error type/message only — no PII (no body, IP, or email)
    logFormFailure("feedback", "send_failed", {
      message: err instanceof Error ? err.message : "unknown error",
    });
    return NextResponse.json(
      { ok: false, error: "send_failed" },
      { status: 502 },
    );
  }

  dispatchServerEvent(SERVER_EVENTS.FORM_SUBMITTED, { form: "feedback" });
  return NextResponse.json({ ok: true });
}
