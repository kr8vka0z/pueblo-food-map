// wranglerStagingParity.test.ts — enforces REVIEW.md check 5 and AGENTS.md
// "Scheduled jobs and observability" on every CI run:
//   1. Every non-inherited top-level key, var, and binding in wrangler.jsonc
//      (including ai, assets, observability, d1_databases, r2_buckets, and any
//      binding section added later) has an env.staging twin.
//   2. env.staging.triggers.crons stays [] so staging never runs prod crons
//      (triggers IS inherited unless explicitly cleared).
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, test } from "vitest";

const WRANGLER_PATH = path.resolve(import.meta.dirname, "../../wrangler.jsonc");

// Top-level keys that Wrangler inherits automatically or that are deliberately
// environment-specific metadata rather than bindings/vars.
const INHERITED_OR_META_KEYS = new Set([
  "$schema",
  "name",
  "main",
  "compatibility_date",
  "compatibility_flags",
  "env",
  "routes",
  "workers_dev",
]);

interface BindingEntry {
  binding?: string;
  name?: string;
}

type WranglerEnv = Record<string, unknown> & {
  vars?: Record<string, string>;
  triggers?: { crons?: string[] };
};

type WranglerConfig = WranglerEnv & {
  env?: Record<string, WranglerEnv>;
};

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

  test("env.staging declares every non-inherited top-level key (including ai, assets, observability, and future binding sections)", () => {
    expect(staging).toBeDefined();
    const missingKeys = Object.keys(cfg).filter((k) => !INHERITED_OR_META_KEYS.has(k) && !(k in (staging ?? {})));
    expect(missingKeys).toEqual([]);
  });

  test("env.staging declares every top-level var", () => {
    const stagingVars = new Set(Object.keys(staging?.vars ?? {}));
    const missing = Object.keys(cfg.vars ?? {}).filter((k) => !stagingVars.has(k));
    expect(missing).toEqual([]);
  });

  test("env.staging mirrors every top-level binding name across object and array binding sections", () => {
    const missing: string[] = [];
    for (const [key, val] of Object.entries(cfg)) {
      if (INHERITED_OR_META_KEYS.has(key) || key === "vars" || key === "triggers") continue;
      const stagingVal = staging?.[key];
      if (Array.isArray(val)) {
        const stagingNames = new Set(
          (Array.isArray(stagingVal) ? stagingVal : [])
            .map((entry: BindingEntry) => entry?.binding ?? entry?.name)
            .filter(Boolean)
        );
        for (const entry of val as BindingEntry[]) {
          const name = entry?.binding ?? entry?.name;
          if (name && !stagingNames.has(name)) {
            missing.push(`${key}.${name}`);
          }
        }
      } else if (val && typeof val === "object" && "binding" in val) {
        const expected = (val as BindingEntry).binding;
        const actual =
          stagingVal && typeof stagingVal === "object" && "binding" in stagingVal
            ? (stagingVal as BindingEntry).binding
            : undefined;
        if (expected && actual !== expected) {
          missing.push(`${key}.${expected}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  test("env.staging explicitly clears inherited cron triggers", () => {
    if ((cfg.triggers?.crons?.length ?? 0) > 0) {
      expect(staging?.triggers?.crons).toEqual([]);
    }
  });
});
