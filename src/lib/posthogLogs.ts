/**
 * posthogLogs.ts — copies scrubbed server console/logger lines to PostHog Logs
 * via OTLP/JSON (#971, matching Rescue Ready #1118 step 5).
 *
 * Every line is scrubbed through `scrubErrorText` (stripping emails, phones,
 * IPs, alert tokens, query strings, and secrets), arbitrary objects are never
 * serialized, and `[posthog]` / `[vinext]` lines are skipped. Dispatched via
 * `ctx.waitUntil` with a 3s timeout; never throws.
 */
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { scrubErrorText } from "@/lib/errorScrub";
import { cleanPath, eventAppEnv, eventHost, requestPath, resolvePostHogKey } from "@/lib/posthogError";
import { SITE_VERSION } from "@/lib/siteVersion";

const LOGS_URL = "https://us.i.posthog.com/i/v1/logs";
const TIMEOUT_MS = 3000;
const MAX_PER_ISOLATE = 1000;
let sentThisIsolate = 0;

type Method = "log" | "info" | "warn" | "error";

// OpenTelemetry severity numbers: INFO 9, WARN 13, ERROR 17.
const SEVERITY: Record<Method, [number, string]> = {
  log: [9, "INFO"],
  info: [9, "INFO"],
  warn: [13, "WARN"],
  error: [17, "ERROR"],
};

const str = (key: string, value: string) => ({ key, value: { stringValue: value } });

/** Strings, numbers, booleans, and Error name+message only — never raw objects. */
function argText(v: unknown): string {
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  if (v === null || v === undefined) return String(v);
  return typeof v === "object" ? "[object]" : String(v);
}

/** Exact OTLP/JSON log record body with allowlisted attributes. */
export function logRecordBody(
  method: Method,
  args: unknown[],
  where: { host: string; appEnv: string; path?: string; nowMs: number },
): Record<string, unknown> {
  const [severityNumber, severityText] = SEVERITY[method];
  return {
    resourceLogs: [
      {
        resource: {
          attributes: [
            str("service.name", "pueblo-food-map"),
            str("deployment.environment", where.appEnv),
            str("host", where.host),
            str("site_version", SITE_VERSION),
          ],
        },
        scopeLogs: [
          {
            scope: { name: "console" },
            logRecords: [
              {
                timeUnixNano: `${where.nowMs}000000`,
                severityNumber,
                severityText,
                body: { stringValue: scrubErrorText(args.map(argText).join(" ")) },
                attributes: where.path ? [str("url.path", cleanPath(where.path))] : [],
              },
            ],
          },
        ],
      },
    ],
  };
}

/** POST one OTLP/JSON log record. Never throws. */
export async function sendLogToPostHog(
  apiKey: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    const res = await fetchImpl(LOGS_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[posthog] log line not copied — PostHog answered ${res.status}`);
  } catch (err) {
    console.warn(`[posthog] log line not copied — ${err instanceof Error ? err.message : String(err)}`);
  }
}

function copyLine(method: Method, args: unknown[]): void {
  try {
    if (typeof args[0] === "string" && /^\[(posthog|vinext)\]/.test(args[0])) return;
    const { env, ctx } = getCloudflareContext();
    const key = resolvePostHogKey(env);
    if (!key || sentThisIsolate >= MAX_PER_ISOLATE) return;
    sentThisIsolate++;
    const host = eventHost(env?.PUBLIC_BASE_URL) ?? "unknown";
    const body = logRecordBody(method, args, {
      host,
      appEnv: eventAppEnv(env?.APP_ENV),
      path: requestPath.getStore(),
      nowMs: Date.now(),
    });
    ctx.waitUntil(sendLogToPostHog(key, body));
  } catch {
    // Copying logs must never break application logging.
  }
}

/**
 * Wrap `console.log`, `info`, `warn`, and `error` once per isolate so every
 * structured log line is also copied to PostHog Logs. Install AFTER
 * `installConsoleErrorCapture` so the error reporter runs first.
 */
export function installConsoleLogCopy(): void {
  const c = console as Console & { __pfmPostHogLogs?: true };
  if (c.__pfmPostHogLogs) return;
  c.__pfmPostHogLogs = true;
  for (const method of ["log", "info", "warn", "error"] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      copyLine(method, args);
    };
  }
}

/** Test-only reset of per-isolate counter. */
export function _resetPostHogLogCounterForTest(): void {
  sentThisIsolate = 0;
}
