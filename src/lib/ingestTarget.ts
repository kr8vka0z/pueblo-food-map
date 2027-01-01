/**
 * ingestTarget.ts — maps a same-origin `/ingest/*` request path to the real
 * PostHog host it proxies to (#485: "reverse proxy so ad-blockers don't hide
 * a large share of visits"), and builds the outgoing request with only the
 * headers PostHog needs (ingestRequest, #858 and #919).
 *
 * WHY a Worker-level proxy in custom-worker.ts instead of next.config.ts
 * rewrites() (the issue body's original plan): PostHog's "Discard client IP
 * data" project setting means PostHog itself can never filter by IP, so the
 * IP-exclusion check (src/lib/ipMatch.ts) has to run somewhere upstream of
 * PostHog — custom-worker.ts's fetch handler is that place, and it needs a
 * plain function (this one) to decide WHERE to forward a request it isn't
 * dropping. Kept out of custom-worker.ts because that file imports from
 * gitignored build output and can't be unit-tested (see its own header).
 *
 * WHY `/static/*` gets its own host: PostHog serves its own client-side JS
 * chunks from a separate assets subdomain (us-assets.i.posthog.com) from
 * its ingestion API (us.i.posthog.com) — this mirrors the two-rule rewrite
 * PostHog's own reverse-proxy docs specify for exactly that split.
 */

const ASSETS_HOST = "https://us-assets.i.posthog.com";
const API_HOST = "https://us.i.posthog.com";

/**
 * Returns the absolute PostHog URL `pathname` (+ optional `search`) should
 * be forwarded to, or null if `pathname` isn't under `/ingest`.
 */
export function ingestTarget(pathname: string, search = ""): string | null {
  if (pathname !== "/ingest" && !pathname.startsWith("/ingest/")) return null;

  const rest = pathname.slice("/ingest".length); // "" | "/" | "/e/" | "/static/array.js"
  const isStatic = rest.startsWith("/static/") || rest === "/static";
  const host = isStatic ? ASSETS_HOST : API_HOST;

  return `${host}${rest || "/"}${search}`;
}

/**
 * The only incoming headers the relay passes on to PostHog (#858): the body's
 * type and compression, content negotiation, the browser's User-Agent, and
 * If-None-Match, so a phone that already has the hosted SDK gets a 304 instead
 * of downloading it again (#1036).
 * Everything else is dropped, in particular the site's sign-in cookie,
 * Authorization, Referer and any client-sent X-Forwarded-For or CF-* header.
 * ingestRequest then adds Origin and X-Forwarded-For itself (#919).
 */
const FORWARDED_HEADERS = ["content-type", "content-encoding", "accept", "accept-encoding", "if-none-match", "user-agent"];

/**
 * Builds the request sent to PostHog: same method and body as `request`, at
 * `target` (from ingestTarget), carrying only FORWARDED_HEADERS plus:
 *
 * - `Origin`: this site's own origin, taken from the request URL. PostHog's
 *   remote config answers `sessionRecording: false` without an Origin on the
 *   project's recording-domain list, and posthog-js fetches that config with
 *   a same-origin GET, for which browsers send no Origin at all. Dropping it
 *   (#858) is what stopped replay on 2026-10-27 (#919).
 * - `X-Forwarded-For`: the visitor IP from Cloudflare's `CF-Connecting-IP`,
 *   so PostHog's GeoIP finds the visitor's city instead of Cloudflare's. Never
 *   the client's own X-Forwarded-For, which anyone can fake. PostHog's
 *   "Discard client IP data" setting throws the IP away after the lookup.
 *
 * WHY two `new Request` calls: copying `request` first keeps its method and
 * body stream as-is, and the second call swaps in the allowlisted headers.
 * Passing `body: request.body` in a fresh init instead needs the non-standard
 * `duplex: "half"` option, which neither lib.dom nor workers-types declares.
 */
export function ingestRequest(target: string, request: Request): Request {
  // Headers iterates with lowercased names, so the lowercase list matches any casing.
  const headers = new Headers([...request.headers].filter(([name]) => FORWARDED_HEADERS.includes(name)));
  headers.set("Origin", new URL(request.url).origin);
  const visitorIp = request.headers.get("CF-Connecting-IP");
  if (visitorIp) headers.set("X-Forwarded-For", visitorIp);
  return new Request(new Request(target, request), { headers });
}

/**
 * True when a `/ingest/*` request originates from a same-origin `/admin` or
 * `/admin/*` page. Used in custom-worker.ts so `AdminErrorCapture` (error-only
 * `$exception` reporting) still reaches PostHog from Kyle's home IP
 * (`ANALYTICS_EXCLUDED_IPS`) while his public map browsing stays dropped
 * (#971). `ingestRequest()` still strips `Referer` before forwarding onward.
 */
export function isAdminIngestBypass(request: Request): boolean {
  const referer = request.headers.get("Referer");
  if (!referer) return false;
  try {
    const reqUrl = new URL(request.url);
    const refUrl = new URL(referer);
    if (refUrl.origin !== reqUrl.origin) return false;
    return refUrl.pathname === "/admin" || refUrl.pathname.startsWith("/admin/");
  } catch {
    return false;
  }
}
