/**
 * siteVersion.ts — unified build version stamped on every browser event,
 * admin exception, server error, server log, and anonymous server event (#971).
 *
 * Injected as `<pkgVersion>+<shortSha>` by vite.config.ts's `define`
 * (`__SITE_VERSION__`). Under Vitest, whose config is separate, falls back
 * to `"dev"`.
 */
declare const __SITE_VERSION__: string | undefined;

export const SITE_VERSION: string =
  typeof __SITE_VERSION__ === "string" && __SITE_VERSION__.length > 0 ? __SITE_VERSION__ : "dev";
