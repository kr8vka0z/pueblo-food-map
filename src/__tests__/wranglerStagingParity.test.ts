// wranglerStagingParity.test.ts — enforces REVIEW.md check 5 and AGENTS.md
// "Scheduled jobs and observability" on every CI run:
//   1. Every top-level var and binding in wrangler.jsonc has an env.staging twin
//      (named Cloudflare environments inherit almost nothing).
//   2. env.staging.triggers.crons stays [] so staging never runs prod crons
//      (triggers IS inherited unless explicitly cleared).
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const WRANGLER_PATH = path.resolve(import.meta.dirname, "../../wrangler.jsonc");

interface BindingEntry {
  binding?: string;
  name?: string;
}

interface WranglerEnv {
  vars?: Record<string, string>;
  d1_databases?: BindingEntry[];
  r2_buckets?: BindingEntry[];
  kv_namespaces?: BindingEntry[];
  ratelimits?: BindingEntry[];
  triggers?: { crons?: string[] };
}

interface WranglerConfig extends WranglerEnv {
  env?: Record<string, WranglerEnv>;
}

function loadWrangler(): WranglerConfig {
  const result = ts.parseConfigFileTextToJson(WRANGLER_PATH, readFileSync(WRANGLER_PATH, "utf8"));
  if (result.error) {
    throw new Error(`Failed to parse wrangler.jsonc: ${JSON.stringify(result.error)}`);
  }
  return result.config as WranglerConfig;
}

describe("wrangler.jsonc — prod vs env.staging parity", () => {
  const cfg = loadWrangler();
  const staging = cfg.env?.staging;

  test("env.staging declares every top-level var", () => {
    expect(staging?.vars).toBeDefined();
    const stagingVars = new Set(Object.keys(staging?.vars ?? {}));
    const missing = Object.keys(cfg.vars ?? {}).filter((k) => !stagingVars.has(k));
    expect(missing).toEqual([]);
  });

  test.each(["d1_databases", "r2_buckets", "kv_namespaces", "ratelimits"] as const)(
    "env.staging declares every top-level %s binding",
    (section) => {
      const stagingNames = new Set((staging?.[section] ?? []).map((b) => b.binding ?? b.name).filter(Boolean));
      const missing = (cfg[section] ?? [])
        .map((b) => b.binding ?? b.name)
        .filter((name): name is string => Boolean(name) && !stagingNames.has(name));
      expect(missing).toEqual([]);
    }
  );

  test("env.staging explicitly clears inherited cron triggers", () => {
    if ((cfg.triggers?.crons?.length ?? 0) > 0) {
      expect(staging?.triggers?.crons).toEqual([]);
    }
  });
});
