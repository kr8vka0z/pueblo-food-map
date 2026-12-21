/**
 * Better Auth config shared by the runtime handler (`auth.ts`) and CLI schema
 * generator (`scripts/auth-cli.config.ts`).
 *
 * Pure function taking `database` because Workers env bindings aren't available
 * at module-import time and the CLI passes a local better-sqlite3 stub. All auth
 * state lives in D1 (`secondaryStorage` intentionally unset; Better Auth's built-in
 * kysely adapter detects D1Database and uses D1's `batch()` API directly).
 */

import type { BetterAuthOptions } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { adminAuthAllowlistPlugin } from "@/lib/adminAuthAllowlistPlugin";
import { sendAdminSignInCodeEmail, SIGN_IN_CODE_MINUTES } from "@/lib/adminSignInCodeEmail";
import { logAdminAuthEvent } from "@/lib/logger";
import {
  authEventsDatabaseHooks,
  authEventsPlugin,
  type AuthEventDeps,
} from "@/lib/authEvents";

/**
 * Exact admin hostnames (mirrors `adminOrigin.ts`). No wildcards, so dynamic
 * Workers version-preview URLs cannot serve admin sign-in.
 */
const ADMIN_ALLOWED_HOSTS = [
  "dev.pueblofoodmap.com",
  "pueblofoodmap.com",
  "pueblo-food-map.kyle-boyd.workers.dev",
];

/**
 * Builds the shared Better Auth config. `satisfies BetterAuthOptions` (rather
 * than a `: BetterAuthOptions` return type) preserves the literal `plugins`
 * tuple so `betterAuth()` infers plugin endpoints like `auth.api.signInEmailOTP`.
 */
export function buildAuthOptions(
  database: NonNullable<BetterAuthOptions["database"]>,
  // Per-environment WebAuthn rpID; only staging overrides the prod default.
  rpID: string = "pueblofoodmap.com",
  // Runtime passes D1 to record `auth_events`; CLI/tests omit it to disable recording.
  authEvents: AuthEventDeps = { db: undefined },
) {
  const signInEventHooks = authEventsDatabaseHooks(authEvents);
  return {
    database,
    // Better Auth throws in production if `secret` is empty (fails closed).
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: {
      allowedHosts: ADMIN_ALLOWED_HOSTS,
      protocol: "https",
      // Dynamic baseURL without a fallback throws when a caller strips the
      // Host header instead of cleanly resolving to "no session".
      fallback: "https://pueblofoodmap.com",
    },
    // Stated explicitly so a future Better Auth default change cannot enable
    // password sign-up; allowlisted email-code sign-in is the only account path.
    emailAndPassword: {
      enabled: false,
    },
    // D1-backed sign-in rate limit (`rateLimit` table from 0004_rate_limit_table.sql).
    // `enabled` mirrors Better Auth's production-only default explicitly, `storage: "database"`
    // keeps counters in D1 instead of memory/KV, and `customRules` override emailOTP's
    // built-in 60s/3 limits (only enforced via `auth.handler`, bypassed by direct `auth.api.*`).
    rateLimit: {
      enabled: process.env.NODE_ENV === "production",
      storage: "database",
      customRules: {
        "/email-otp/send-verification-otp": { window: 3600, max: 5 },
        "/sign-in/email-otp": { window: 900, max: 10 },
      },
    },
    // 12h rolling session (refreshes at most once per hour to avoid DB writes on
    // every request). Better Auth has no additive absolute cap alongside rolling
    // refresh (`disableSessionRefresh` replaces rolling rather than capping it).
    session: {
      expiresIn: 60 * 60 * 12,
      updateAge: 60 * 60,
    },
    // `useSecureCookies: false` is REQUIRED: when true, Better Auth auto-prepends
    // `__Secure-` ahead of our `__Host-` name (`__Secure-__Host-session_token`),
    // causing browsers to drop the cookie. Because `useSecureCookies: false` clears
    // `Secure` across the whole cookie jar, every cookie Better Auth can emit
    // restores `secure: true` explicitly below (with `path: "/"` and no `Domain`
    // so `__Host-` invariants hold).
    advanced: {
      // Better Auth's default header list omits CF-Connecting-IP.
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip"],
      },
      useSecureCookies: false,
      cookies: {
        session_token: {
          name: "__Host-session_token",
          attributes: { secure: true },
        },
        session_data: { attributes: { secure: true } },
        account_data: { attributes: { secure: true } },
        dont_remember: { attributes: { secure: true } },
        "better-auth-passkey": { attributes: { secure: true } },
      },
    },
    plugins: [
      // 6-digit same-tab sign-in code stored hashed in `verification`.
      // `adminAuthAllowlistPlugin` blocks every other /email-otp/* path.
      emailOTP({
        otpLength: 6,
        expiresIn: SIGN_IN_CODE_MINUTES * 60,
        allowedAttempts: 3,
        storeOTP: "hashed",
        sendVerificationOTP: async ({ email, otp, type }) => {
          // Belt-and-braces guard alongside the allowlist plugin.
          if (type !== "sign-in") return;
          await sendAdminSignInCodeEmail({ email, otp });
        },
      }),
      // Env-driven rpID isolates prod and staging passkeys; userVerification:
      // "required" forces authenticator PIN/biometric (default is "preferred").
      passkey({
        rpID,
        rpName: "Pueblo Food Map Admin",
        origin: ADMIN_ALLOWED_HOSTS.map((host) => `https://${host}`),
        authenticatorSelection: {
          userVerification: "required",
        },
      }),
      // Must sit BEFORE `adminAuthAllowlistPlugin`, which short-circuits
      // non-allowlisted sign-in-code requests before later hooks run.
      authEventsPlugin(authEvents),
      // CRITICAL: must stay LAST so all other plugins' routes are registered
      // before its path-matched hooks run.
      adminAuthAllowlistPlugin(),
    ],
    // Runs alongside `adminAuthAllowlistPlugin`'s own `databaseHooks` (Better Auth
    // collects both into one array). `logAdminAuthEvent` emits a PII-free label to
    // Workers Logs; `signInEventHooks` writes the durable `auth_events` row.
    databaseHooks: {
      session: {
        create: {
          after: async (session, ctx) => {
            logAdminAuthEvent("login");
            await signInEventHooks.session.create.after(session, ctx);
          },
        },
      },
    },
  } satisfies BetterAuthOptions;
}
