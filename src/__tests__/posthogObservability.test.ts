import { describe, test, expect, vi, beforeEach } from "vitest";
import {
  cleanPath,
  eventAppEnv,
  eventHost,
  exceptionEventBody,
  sendExceptionToPostHog,
} from "@/lib/posthogError";
import { logRecordBody, sendLogToPostHog } from "@/lib/posthogLogs";
import { buildServerEventBody, sendServerEvent, SERVER_EVENTS } from "@/lib/posthogServerEvent";
import { logCspViolation, logFormFailure, setLoggerEventSink } from "@/lib/logger";
import { adminBeforeSend } from "@/components/AdminErrorCapture";
import { setConsentChoice } from "@/lib/consent";

describe("posthogError", () => {
  test("cleanPath strips origin, query string, hash, and alert tokens", () => {
    expect(cleanPath("https://pueblofoodmap.com/alerts/confirm?t=secret123#top")).toBe("/alerts/confirm");
    expect(cleanPath("/admin/places?q=jane@example.com")).toBe("/admin/places");
  });

  test("eventHost and eventAppEnv extract production and staging cleanly", () => {
    expect(eventHost("https://pueblofoodmap.com")).toBe("pueblofoodmap.com");
    expect(eventHost("https://dev.pueblofoodmap.com")).toBe("dev.pueblofoodmap.com");
    expect(eventHost("not-a-url")).toBeNull();
    expect(eventAppEnv("production")).toBe("production");
    expect(eventAppEnv(undefined)).toBe("unknown");
  });

  test("exceptionEventBody builds scrubbed PostHog $exception payload with privacy guards", () => {
    const err = new TypeError("Failed sending to user@example.com at 198.51.100.7");
    const body = exceptionEventBody(
      "phc_test",
      err,
      { source: "request", path: "/alerts/confirm?t=secret", routeType: "route", routePath: "/alerts/confirm" },
      { host: "pueblofoodmap.com", appEnv: "production" },
    );

    expect(body.event).toBe("$exception");
    expect(body.api_key).toBe("phc_test");
    expect(typeof body.distinct_id).toBe("string");
    const props = body.properties as Record<string, unknown>;
    expect(props.$process_person_profile).toBe(false);
    expect(props.$geoip_disable).toBe(true);
    expect(props.$host).toBe("pueblofoodmap.com");
    expect(props.$pathname).toBe("/alerts/confirm");
    expect(props.$current_url).toBe("https://pueblofoodmap.com/alerts/confirm");
    expect(props.site_version).toBeTypeOf("string");
    const list = props.$exception_list as Array<{ value: string }>;
    expect(list[0].value).not.toContain("user@example.com");
    expect(list[0].value).not.toContain("198.51.100.7");
  });

  test("sendExceptionToPostHog never throws on network errors", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failFetch = vi.fn().mockRejectedValue(new Error("network down"));
    await expect(sendExceptionToPostHog({ event: "$exception" }, failFetch as unknown as typeof fetch)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("posthogLogs", () => {
  test("logRecordBody scrubs PII and drops arbitrary object payloads", () => {
    const body = logRecordBody(
      "warn",
      ["login failed for admin@example.com from 203.0.113.10", { email: "secret@example.com" }],
      { host: "pueblofoodmap.com", appEnv: "production", path: "/alerts/stop?t=xyz", nowMs: 1700000000000 },
    );
    const json = JSON.stringify(body);
    expect(json).not.toContain("admin@example.com");
    expect(json).not.toContain("secret@example.com");
    expect(json).not.toContain("203.0.113.10");
    expect(json).not.toContain("t=xyz");
    expect(json).toContain("[object]");
    expect(json).toContain("pueblo-food-map");
  });

  test("sendLogToPostHog never throws on non-200 responses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const badFetch = vi.fn().mockResolvedValue(new Response("err", { status: 500 }));
    await expect(sendLogToPostHog("phc_test", {}, badFetch as unknown as typeof fetch)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("posthogServerEvent", () => {
  test("buildServerEventBody enforces privacy invariants last so callers cannot override them", () => {
    const body = buildServerEventBody(
      "phc_test",
      "pueblofoodmap.com",
      SERVER_EVENTS.FORM_SUBMITTED,
      {
        form: "suggest",
        // Attempted overrides must not win:
        $process_person_profile: true as unknown as boolean,
        $geoip_disable: false as unknown as boolean,
        $host: "evil.example",
      },
      { appEnv: "production" },
    );
    const props = body.properties as Record<string, unknown>;
    expect(body.event).toBe("server_form_submitted");
    expect(props.form).toBe("suggest");
    expect(props.$host).toBe("pueblofoodmap.com");
    expect(props.$process_person_profile).toBe(false);
    expect(props.$geoip_disable).toBe(true);
    expect(props.site_version).toBeTypeOf("string");
  });

  test("buildServerEventBody scrubs emails, alert tokens, and secrets from string and array properties", () => {
    const body = buildServerEventBody(
      "phc_test",
      "pueblofoodmap.com",
      SERVER_EVENTS.CSP_VIOLATION,
      {
        blocked_uri: "https://pueblofoodmap.com/alerts/confirm?t=live-token-123",
        path: "https://pueblofoodmap.com/alerts/stop?t=another-token",
        note: "user@example.com phc_secret1234567890",
        tags: ["ok", "jane@example.com"],
      },
    );
    const json = JSON.stringify(body.properties);
    expect(json).not.toContain("live-token-123");
    expect(json).not.toContain("another-token");
    expect(json).not.toContain("user@example.com");
    expect(json).not.toContain("jane@example.com");
    expect(json).not.toContain("phc_secret1234567890");
  });

  test("logCspViolation restricts CSP fields before emitting server_csp_violation", () => {
    const captured: Array<{ event: string; props: Record<string, unknown> }> = [];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setLoggerEventSink((event, props) => {
      captured.push({ event, props: props as Record<string, unknown> });
    });
    try {
      logCspViolation({
        violatedDirective: "script-src 'self' https://evil.example?secret=1",
        blockedUri: "https://pueblofoodmap.com/alerts/confirm?t=live-secret-token",
        documentUri: "https://pueblofoodmap.com/alerts/stop?t=live-stop-token",
      });
      logCspViolation({
        violatedDirective: "script-src",
        blockedUri: "inline",
        documentUri: "https://pueblofoodmap.com/food-pantries",
      });
      logCspViolation({
        violatedDirective: "not valid! directive",
        blockedUri: "raw arbitrary text jane@example.com",
        documentUri: "not-a-url",
      });

      expect(captured).toHaveLength(3);
      expect(captured[0].props).toEqual({
        directive: "script-src",
        blocked_uri: "https://pueblofoodmap.com",
        path: "https://pueblofoodmap.com/alerts/stop",
      });
      expect(captured[1].props).toEqual({
        directive: "script-src",
        blocked_uri: "inline",
        path: "https://pueblofoodmap.com/food-pantries",
      });
      expect(captured[2].props).toEqual({
        directive: undefined,
        blocked_uri: undefined,
        path: undefined,
      });
    } finally {
      setLoggerEventSink(null);
      warn.mockRestore();
    }
  });

  test("sendServerEvent is a no-op without key or host and never throws", async () => {
    const spy = vi.fn();
    await sendServerEvent(undefined, "pueblofoodmap.com", SERVER_EVENTS.FORM_SUBMITTED, { form: "suggest" }, { fetchImpl: spy as unknown as typeof fetch });
    await sendServerEvent("phc_test", null, SERVER_EVENTS.FORM_SUBMITTED, { form: "suggest" }, { fetchImpl: spy as unknown as typeof fetch });
    expect(spy).not.toHaveBeenCalled();
  });

  test("logger event sink receives real server failures but ignores noisy Turnstile bot rejections", () => {
    const sink = vi.fn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    setLoggerEventSink(sink);
    try {
      logFormFailure("suggest", "turnstile_failed");
      expect(sink).not.toHaveBeenCalled();

      logFormFailure("suggest", "send_failed", { status: 502 });
      expect(sink).toHaveBeenCalledWith("server_form_failed", {
        form: "suggest",
        reason: "send_failed",
        status: 502,
      });
    } finally {
      setLoggerEventSink(null);
      warn.mockRestore();
      err.mockRestore();
    }
  });
});

describe("AdminErrorCapture — adminBeforeSend", () => {
  beforeEach(() => {
    for (const part of document.cookie.split(";")) {
      const name = part.split("=")[0]?.trim();
      if (name) document.cookie = `${name}=; Max-Age=0; path=/`;
    }
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true });
    window.history.replaceState(null, "", "/admin/places?q=Jane+Doe");
  });

  test("drops non-exception events, events outside /admin, and events when opted out or DNT/GPC", () => {
    expect(adminBeforeSend({ event: "$pageview", properties: {} })).toBeNull();
    setConsentChoice("declined");
    expect(adminBeforeSend({ event: "$exception", properties: {} })).toBeNull();
    setConsentChoice("accepted");
    Object.defineProperty(navigator, "doNotTrack", { value: "1", configurable: true });
    expect(adminBeforeSend({ event: "$exception", properties: {} })).toBeNull();
    Object.defineProperty(navigator, "doNotTrack", { value: null, configurable: true });
    window.history.replaceState(null, "", "/food-pantries");
    expect(adminBeforeSend({ event: "$exception", properties: {} })).toBeNull();
  });

  test("keeps only allowlisted scrubbed properties and forces $process_person_profile: false on /admin $exception events", () => {
    const out = adminBeforeSend({
      event: "$exception",
      properties: {
        token: "phc_keep_token",
        distinct_id: "anon-id",
        $process_person_profile: true,
        $current_url: "https://pueblofoodmap.com/admin/places?q=Jane+Doe",
        $pathname: "/admin/places",
        $exception_list: [{ value: "Error for jane@example.com" }],
        $referrer: "https://pueblofoodmap.com/admin/login?secret=1",
        custom_secret: "drop-me",
      } as Record<string, unknown>,
    });
    expect(out).not.toBeNull();
    expect(out?.properties?.token).toBe("phc_keep_token");
    expect(out?.properties?.$process_person_profile).toBe(false);
    expect(out?.properties?.$current_url).toBe("https://pueblofoodmap.com/admin/places");
    expect(out?.properties).not.toHaveProperty("$referrer");
    expect(out?.properties).not.toHaveProperty("custom_secret");
    expect(JSON.stringify(out?.properties?.$exception_list)).not.toContain("jane@example.com");
    expect(out?.properties?.site_version).toBeTypeOf("string");
  });
});
