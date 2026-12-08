/**
 * consent.ts — notice-only analytics consent for Pueblo Food Map (#971),
 * matching Rescue Ready's model (first-party `pfm-consent` cookie + DNT/GPC
 * signals, with `forgetPostHog` wiping every `ph_*` cookie and storage key
 * whenever a visitor opts out).
 *
 * WHY client-readable (not SSR `next/headers` cookies()): Pueblo Food Map's
 * public pages (`/`, `/venue/[id]`, `/food-pantries`, `/privacy`, `/es/*`)
 * are statically prerendered without reading cookies server-side
 * (ARCHITECTURE.md "i18n model", #287). Reading `document.cookie` and
 * `navigator.doNotTrack` / `navigator.globalPrivacyControl` on the client
 * keeps every public route static while honoring opt-out and DNT/GPC before
 * PostHog initializes. `isTrackingAllowedFromHeaders` is also exported as a
 * pure helper for any server route that needs the same rule.
 */

export const CONSENT_COOKIE = "pfm-consent";
export type ConsentChoice = "accepted" | "declined";

const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 1 year
const listeners = new Set<() => void>();

/** True when the browser sends Do Not Track or Global Privacy Control. */
export function hasBrowserOptOutSignal(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/** Reads `pfm-consent` from a raw Cookie header or `document.cookie`. */
export function parseConsentCookie(cookieString: string): ConsentChoice | null {
  for (const part of cookieString.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name !== CONSENT_COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    return value === "accepted" || value === "declined" ? value : null;
  }
  return null;
}

/** Current stored consent choice, or `null` if unanswered. */
export function getConsentChoice(): ConsentChoice | null {
  if (typeof document === "undefined") return null;
  return parseConsentCookie(document.cookie);
}

/** Saves the visitor's choice in a first-party host-only cookie and notifies subscribers. */
export function setConsentChoice(choice: ConsentChoice): void {
  if (typeof document !== "undefined") {
    const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${CONSENT_COOKIE}=${choice}; Max-Age=${CONSENT_MAX_AGE_SECONDS}; path=/; SameSite=Lax${secure}`;
  }
  for (const listener of listeners) {
    listener();
  }
}

/** Subscribe to same-tab consent changes (CookieNotice buttons, Privacy page toggle). */
export function subscribeConsentChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Notice-only rule: analytics runs unless the visitor declined or the browser
 * sent DNT/GPC.
 */
export function isTrackingAllowed(): boolean {
  return !hasBrowserOptOutSignal() && getConsentChoice() !== "declined";
}

/**
 * Notice shows only when unanswered AND the browser has not already sent
 * DNT/GPC (a DNT/GPC browser already answered and never sees the bar).
 */
export function shouldShowCookieNotice(pathname: string): boolean {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return false;
  return getConsentChoice() === null && !hasBrowserOptOutSignal();
}

/** Pure server-side equivalent of `isTrackingAllowed()` from request headers. */
export function isTrackingAllowedFromHeaders(headers: Pick<Headers, "get">): boolean {
  if (headers.get("dnt") === "1" || headers.get("sec-gpc") === "1") return false;
  const choice = parseConsentCookie(headers.get("cookie") ?? "");
  return choice !== "declined";
}

/**
 * Deletes every PostHog cookie and storage entry from this browser without
 * needing posthog-js loaded (`ph_<token>_posthog`, `localStorage`,
 * `sessionStorage`, `__ph_opt_in_out_*`, and `pfm_returning`).
 */
export function forgetPostHog(token?: string): void {
  if (typeof document !== "undefined") {
    const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : "";
    if (token) {
      document.cookie = `ph_${token}_posthog=; Max-Age=0; path=/; SameSite=Lax${secure}`;
    }
    // Also clear any ph_*_posthog cookie present even when token is omitted or rotated.
    for (const part of document.cookie.split(";")) {
      const eq = part.indexOf("=");
      const name = (eq === -1 ? part : part.slice(0, eq)).trim();
      if (/^ph_.*_posthog$/.test(name)) {
        document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax${secure}`;
      }
    }
  }
  if (typeof window === "undefined") return;
  for (const storeName of ["localStorage", "sessionStorage"] as const) {
    try {
      const store = window[storeName];
      const keys = Object.keys(store);
      for (const key of keys) {
        const matchesToken = token ? key.startsWith(`ph_${token}_`) || key === `__ph_opt_in_out_${token}` : false;
        const matchesAnyPh =
          /^ph_.*_posthog$/.test(key) ||
          /^__ph_opt_in_out_/.test(key) ||
          key === "pfm_returning" ||
          key === "pfm_returning_tab";
        if (matchesToken || matchesAnyPh) {
          store.removeItem(key);
        }
      }
    } catch {
      // Storage blocked — posthog-js could not have written there either.
    }
  }
}
