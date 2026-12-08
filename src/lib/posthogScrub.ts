/**
 * posthogScrub.ts — PostHog `before_send` scrubber (#971). Pure (no React,
 * no posthog-js import).
 *
 * WHY walk BOTH object keys AND string values:
 *   - `/alerts/confirm?t=<token>` and `/alerts/stop?t=<token>` carry a live
 *     subscription bearer token. posthog-js puts `location.href` into
 *     `$current_url`, `$referrer`, `$elements_chain`, and — critically — as
 *     plain-object KEYS inside `$$heatmap`'s `$heatmap_data`. Scrubbing only
 *     values still leaks tokens in heatmap keys.
 *   - When two keys scrub to the same URL and both values are arrays (e.g.
 *     heatmap coordinate arrays after two token URLs collapse to `/alerts/confirm`),
 *     the arrays are merged so no coordinates are lost.
 *   - Only plain objects are rebuilt; `Date` instances (such as `event.timestamp`)
 *     pass through intact (rebuilding `Date` via `Object.entries` turns it into
 *     `{}`, which PostHog rejects with 400).
 *
 * WHY strip element text on sensitive paths:
 *   - Autocapture, dead clicks, and rage clicks capture clicked DOM text into
 *     `$el_text`, `$elements`, and `$elements_chain`. On `/alerts/*` and public
 *     form routes (`/events/share`, `/feedback`, `/suggest`, `/report/*`),
 *     live previews or status text can echo user-typed content. Dropping those
 *     properties in `before_send` guarantees zero personal text leaves even if
 *     a future element omits `ph-no-capture`.
 */
import { scrubLocation } from "@/lib/errorScrub";

const SENSITIVE_ELEMENT_KEYS = new Set(["$el_text", "$elements", "$elements_chain"]);
const MAPBOX_DIRECTIONS_RE = /^https?:\/\/api\.mapbox\.com\/directions\//i;

/**
 * Session-replay network capture scrubber (defense-in-depth alongside
 * project-level `capture_performance_opt_in: false` and client
 * `capture_performance: { network_timing: false, web_vitals: true }`).
 * Drops Mapbox walking-directions requests (whose URL path embeds raw
 * visitor GPS coordinates) and scrubs alert bearer-token URLs.
 */
export function maskCapturedNetworkRequest<T extends { name?: string }>(request: T): T | null {
  if (!request || typeof request.name !== "string") return request;
  if (MAPBOX_DIRECTIONS_RE.test(request.name)) return null;
  const scrubbedName = scrubLocation(request.name);
  if (scrubbedName !== request.name) {
    return { ...request, name: scrubbedName };
  }
  return request;
}

/** True for private-token pages and public form routes whose DOM can echo visitor-typed text. */
export function isSensitivePath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0];
  return /^(?:\/es)?\/(alerts|events\/share|feedback|suggest|report|admin)(\/|$)/.test(path);
}

/** True for alert bearer-token pages whose URL carries `?t=<token>`. */
export function isAlertTokenPath(pathname: string): boolean {
  const path = pathname.split(/[?#]/)[0];
  return /^(?:\/es)?\/alerts\/(confirm|stop)(\/|$)/.test(path);
}

/** Applies `scrub` to every string value AND plain-object key inside `value` (walked deep). */
export function mapStrings(value: unknown, scrub: (s: string) => string): unknown {
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, scrub));
  const proto = value !== null && typeof value === "object" ? Object.getPrototypeOf(value) : undefined;
  if (proto === Object.prototype || proto === null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as object)) {
      const sk = scrub(k);
      const sv = mapStrings(v, scrub);
      if (sk in out && Array.isArray(out[sk]) && Array.isArray(sv)) {
        out[sk] = [...(out[sk] as unknown[]), ...sv];
      } else {
        out[sk] = sv;
      }
    }
    return out;
  }
  return value;
}

function eventPathname(props: Record<string, unknown>): string | null {
  if (typeof props.$pathname === "string") return props.$pathname;
  if (typeof props.$current_url === "string") {
    try {
      return new URL(props.$current_url).pathname;
    } catch {
      return props.$current_url;
    }
  }
  return null;
}

/**
 * PostHog `before_send` sanitizer: scrubs alert token URLs from all keys and
 * values, and strips `$el_text`/`$elements`/`$elements_chain` on sensitive paths.
 */
export function scrubPostHogEvent<T>(event: T, opts?: { sensitivePage?: boolean }): T {
  const scrubbed = mapStrings(event, scrubLocation);
  if (
    scrubbed !== null &&
    typeof scrubbed === "object" &&
    "properties" in scrubbed &&
    scrubbed.properties !== null &&
    typeof scrubbed.properties === "object"
  ) {
    const props = scrubbed.properties as Record<string, unknown>;
    const path = eventPathname(props);
    if (opts?.sensitivePage || (path !== null && isSensitivePath(path))) {
      for (const key of SENSITIVE_ELEMENT_KEYS) {
        delete props[key];
      }
    }
  }
  return scrubbed as T;
}
