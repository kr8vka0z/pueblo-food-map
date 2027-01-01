// posthogLoader.test.tsx: the hosted script is fetched once, and a blocked one never breaks the page (#1036).
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const w = window as unknown as { posthog?: unknown };
const scripts = () => [...document.head.querySelectorAll<HTMLScriptElement>('script[src^="/ingest/static/"]')];
let loadPostHog: typeof import("@/lib/posthogLoader").loadPostHog;

beforeEach(async () => {
  vi.resetModules();
  ({ loadPostHog } = await import("@/lib/posthogLoader"));
});
afterEach(() => {
  delete w.posthog;
  scripts().forEach((s) => s.remove());
});

it("adds the unpinned same-origin script once and gives every caller its instance", async () => {
  const both = Promise.all([loadPostHog(), loadPostHog()]);
  expect(scripts().map((s) => s.getAttribute("src"))).toEqual(["/ingest/static/array.js"]);
  w.posthog = { init: () => {} };
  scripts()[0].dispatchEvent(new Event("load"));
  expect(await both).toEqual([w.posthog, w.posthog]);
  expect(await loadPostHog()).toBe(w.posthog);
  expect(scripts()).toHaveLength(1);
});

it.each(["error", "load"])("resolves null when the script is blocked (%s, no PostHog), and the next call retries", async (type) => {
  const first = loadPostHog();
  scripts()[0].dispatchEvent(new Event(type));
  expect(await first).toBeNull();
  const second = loadPostHog();
  expect(scripts()).toHaveLength(1);
  w.posthog = { init: () => {} };
  scripts()[0].dispatchEvent(new Event("load"));
  expect(await second).toBe(w.posthog);
});
