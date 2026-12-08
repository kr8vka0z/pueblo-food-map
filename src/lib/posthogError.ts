/**
 * posthogError.ts — reports server errors to PostHog Error Tracking (#971,
 * matching Rescue Ready #1118/#1371).
 *
 * Every `console.error` the Worker writes and every crash vinext catches
 * (src/instrumentation.ts `onRequestError` + custom-worker.ts `fetch`/`scheduled`)
 * is scrubbed by `scrubErrorText` and sent as one anonymous `$exception` event
 * via plain `fetch` in `ctx.waitUntil` (3s timeout, never throws, never delays
 * a response, never loops on its own failures).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { getCloudflareContext } from "@/lib/cloudflareContext";
import { scrubErrorText } from "@/lib/errorScrub";
import { SITE_VERSION } from "@/lib/siteVersion";

const CAPTURE_URL = "https://us.i.posthog.com/i/v0/e/";
const TIMEOUT_MS = 3000;
const MAX_PER_ISOLATE = 200;
let sentThisIsolate = 0;

export type ErrorSource = "request" | "console" | "scheduled";

export interface ErrorContext {
  source: ErrorSource;
  path?: string;
  routeType?: string;
  routePath?: string;
  level?: "error" | "warning";
}

/** Tracks the current request pathname so deep `console.error` calls still name the page. */
export const requestPath = new AsyncLocalStorage<string>();

/** Path only: no origin, no query string, no hash, tokens scrubbed. */
export function cleanPath(path: string): string {
  return scrubErrorText(path.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0] || "/");
}

/**
 * True only under `vite dev`. Without this check, a local Vite dev run
 * inherits wrangler.jsonc's top-level `PUBLIC_BASE_URL` and `APP_ENV` and
 * would misreport local crashes as production.
 */
function onViteDevServer(): boolean {
  return (import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "development";
}

declare const __POSTHOG_KEY__: string | undefined;

const BUILD_POSTHOG_KEY =
  typeof __POSTHOG_KEY__ === "string" && __POSTHOG_KEY__.length > 0 ? __POSTHOG_KEY__ : undefined;

/** Resolves the public PostHog ingestion key from Worker env, build-time define, or Node env. */
export function resolvePostHogKey(env?: Partial<CloudflareEnv>): string | undefined {
  const key = env?.POSTHOG_KEY || BUILD_POSTHOG_KEY || process.env.NEXT_PUBLIC_POSTHOG_KEY;
  return key && key.length > 0 ? key : undefined;
}

/** Environment tag for server-sent PostHog payloads (`"local"` under `vite dev`). */
export function eventAppEnv(appEnv: string | undefined): string {
  if (onViteDevServer()) return "local";
  return appEnv || "unknown";
}

/** Hostname for server-sent PostHog payloads (`"localhost"` under `vite dev`, never prod). */
export function eventHost(baseUrl: string | undefined): string | null {
  if (onViteDevServer()) return "localhost";
  if (!baseUrl) return null;
  try {
    return new URL(baseUrl).hostname;
  } catch {
    return null;
  }
}

/** V8 stack lines ("at fn (file:1:2)" or "at file:1:2") as PostHog raw frames, innermost last. */
function frames(stack: string | undefined): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const line of (stack ?? "").split("\n")) {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    out.push({
      platform: "custom",
      lang: "javascript",
      function: scrubErrorText(m[1] ?? "?"),
      filename: scrubErrorText(m[2]),
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !m[2].includes("node_modules"),
    });
  }
  return out.reverse();
}

/** Exact PostHog `$exception` payload (allowlisted fields only). */
export function exceptionEventBody(
  apiKey: string,
  err: unknown,
  ctx: ErrorContext,
  where: { host: string; appEnv: string },
): Record<string, unknown> {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : String(err));
  const path = ctx.path ? cleanPath(ctx.path) : undefined;
  return {
    api_key: apiKey,
    event: "$exception",
    distinct_id: crypto.randomUUID(),
    properties: {
      $exception_list: [
        {
          type: scrubErrorText(e.name || "Error"),
          value: scrubErrorText(e.message || String(err)),
          mechanism: { handled: ctx.source !== "request", synthetic: !(err instanceof Error) },
          stacktrace: { type: "raw", frames: frames(e.stack) },
        },
      ],
      $exception_level: ctx.level ?? "error",
      source: ctx.source,
      ...(ctx.routeType ? { route_type: ctx.routeType } : {}),
      ...(ctx.routePath ? { route_path: cleanPath(ctx.routePath) } : {}),
      ...(path ? { $pathname: path, $current_url: `https://${where.host}${path}` } : {}),
      $host: where.host,
      app_env: where.appEnv,
      site_version: SITE_VERSION,
      $process_person_profile: false,
      $geoip_disable: true,
    },
  };
}

/** POST one `$exception` event. Never throws. */
export async function sendExceptionToPostHog(
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    const res = await fetchImpl(CAPTURE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[posthog] error not reported — PostHog answered ${res.status}`);
  } catch (err) {
    console.warn(`[posthog] error not reported — ${err instanceof Error ? err.message : String(err)}`);
  }
}

const reported = new WeakSet<object>();

/**
 * Report one server error to PostHog in the background via `ctx.waitUntil`.
 * No-op when no PostHog key is configured or outside a Cloudflare Worker.
 */
export function reportError(err: unknown, ctx: ErrorContext): void {
  try {
    if (err !== null && typeof err === "object") {
      if (reported.has(err)) return;
      reported.add(err);
    }
    const { env, ctx: exec } = getCloudflareContext();
    const key = resolvePostHogKey(env);
    if (!key || sentThisIsolate >= MAX_PER_ISOLATE) return;
    sentThisIsolate++;
    const path = ctx.path ?? requestPath.getStore();
    const host = eventHost(env?.PUBLIC_BASE_URL) ?? "unknown";
    const body = exceptionEventBody(key, err, { ...ctx, path }, { host, appEnv: eventAppEnv(env?.APP_ENV) });
    exec.waitUntil(sendExceptionToPostHog(body));
  } catch (e) {
    console.warn(`[posthog] error not reported — ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Formats console.error arguments safely without serializing arbitrary objects. */
function errorFromConsoleArgs(args: unknown[]): unknown {
  const existing = args.find((a): a is Error => a instanceof Error);
  if (existing) return existing;
  const text = args
    .map((a) => (typeof a === "string" || typeof a === "number" || typeof a === "boolean" ? String(a) : "[object]"))
    .join(" ");
  return new Error(text || "console.error");
}

/**
 * Wraps `console.error` once per isolate so every server error log also lands
 * in PostHog Error Tracking. Skips `[posthog]` (no loop) and `[vinext]`
 * (framework request crashes already arrive via `onRequestError`).
 */
export function installConsoleErrorCapture(): void {
  const c = console as Console & { __pfmPostHogErrors?: true };
  if (c.__pfmPostHogErrors) return;
  c.__pfmPostHogErrors = true;
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    original(...args);
    if (typeof args[0] === "string" && /^\[(posthog|vinext)\]/.test(args[0])) return;
    reportError(errorFromConsoleArgs(args), { source: "console" });
  };
}

/** Test-only reset of per-isolate counter. */
export function _resetPostHogErrorCounterForTest(): void {
  sentThisIsolate = 0;
}
