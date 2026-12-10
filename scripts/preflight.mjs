#!/usr/bin/env node
// scripts/preflight.mjs — Fast local pre-PR check and proof generator.
//
// Runs fast local gates (oxlint + check-banned, tsgo typecheck, design:drift,
// scoped Vitest tests) and checks deterministic REVIEW.md standing rules on the
// branch diff before pushing, then prints a ready-to-paste `## How it was tested`
// block for the PR description.
//
// Usage:
//   npm run preflight [-- --base origin/dev] [--full-tests] [--no-tests] [--diff-only]

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const FULL_TEST_TRIGGER_RE =
  /^(?:package\.json|package-lock\.json|vitest\.config\.|tsconfig\.json|wrangler\.jsonc|migrations\/|\.github\/workflows\/|DESIGN\.md)/;

export function parseAddedLinesFromDiff(diffText) {
  const addedByFile = new Map();
  let currentFile = null;
  let currentLine = 0;

  for (const rawLine of diffText.split("\n")) {
    if (rawLine.startsWith("+++ b/")) {
      currentFile = rawLine.slice("+++ b/".length);
      if (!addedByFile.has(currentFile)) addedByFile.set(currentFile, []);
      continue;
    }
    if (rawLine.startsWith("+++ /dev/null")) {
      currentFile = null;
      continue;
    }
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      currentLine = Number(hunkMatch[1]);
      continue;
    }
    if (!currentFile) continue;
    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      addedByFile.get(currentFile).push({ line: currentLine, text: rawLine.slice(1) });
      currentLine += 1;
    } else if (!rawLine.startsWith("-") && !rawLine.startsWith("\\")) {
      currentLine += 1;
    }
  }
  return addedByFile;
}

export function checkWranglerStagingParity(wranglerText) {
  const parsed = ts.parseConfigFileTextToJson("wrangler.jsonc", wranglerText);
  if (parsed.error || !parsed.config) {
    return ["wrangler.jsonc failed to parse as JSONC"];
  }
  const cfg = parsed.config;
  const staging = cfg.env?.staging;
  if (!staging) return ["wrangler.jsonc is missing env.staging block"];

  const issues = [];
  const stagingVars = new Set(Object.keys(staging.vars ?? {}));
  for (const key of Object.keys(cfg.vars ?? {})) {
    if (!stagingVars.has(key)) {
      issues.push(`wrangler.jsonc top-level var "${key}" is missing its env.staging.vars twin (REVIEW.md check 5)`);
    }
  }

  for (const section of ["d1_databases", "r2_buckets", "kv_namespaces", "ratelimits"]) {
    const stagingNames = new Set((staging[section] ?? []).map((b) => b.binding ?? b.name).filter(Boolean));
    for (const item of cfg[section] ?? []) {
      const name = item.binding ?? item.name;
      if (name && !stagingNames.has(name)) {
        issues.push(`wrangler.jsonc top-level ${section} "${name}" is missing its env.staging twin (REVIEW.md check 5)`);
      }
    }
  }

  if (Array.isArray(cfg.triggers?.crons) && cfg.triggers.crons.length > 0) {
    if (!Array.isArray(staging.triggers?.crons) || staging.triggers.crons.length > 0) {
      issues.push("wrangler.jsonc env.staging.triggers.crons must stay [] so staging never runs prod crons (AGENTS.md)");
    }
  }

  return issues;
}

export function auditChangedDiff({ changedFiles, addedLinesByFile, wranglerText }) {
  const errors = [];
  const warnings = [];

  for (const [file, lines] of addedLinesByFile.entries()) {
    const isTestFile = /(?:__tests__\/|\.test\.[tj]sx?$|\.test\.mjs$)/.test(file);
    if (!file.startsWith("src/") || isTestFile) continue;

    for (const { line, text } of lines) {
      const trimmed = text.trim();
      const isComment = trimmed.startsWith("//") || trimmed.startsWith("*");
      if (isComment) continue;

      if (/dangerouslySetInnerHTML/.test(text) && /JSON\.stringify/.test(text) && !/serializeJsonLd/.test(text)) {
        errors.push(`${file}:${line} — JSON-LD must use serializeJsonLd, never raw JSON.stringify (REVIEW.md Security)`);
      }
    }
  }

  if (changedFiles.includes("wrangler.jsonc") && wranglerText) {
    errors.push(...checkWranglerStagingParity(wranglerText));
  }

  if (changedFiles.includes("package.json")) {
    const pkgAdded = addedLinesByFile.get("package.json") ?? [];
    if (pkgAdded.some(({ text }) => /"(?:next|vinext|vite)"\s*:/.test(text))) {
      warnings.push("next/vinext/vite version changed — run `bash scripts/check-pages-serve.sh` and note it in ## How it was tested (REVIEW.md)");
    }
  }

  if (changedFiles.some((f) => f.startsWith("migrations/"))) {
    warnings.push("Migration added — confirm staging migration ordering in ## How it was tested (REVIEW.md)");
  }

  return { errors, warnings };
}

export function formatHowItWasTested({ gates, warnings }) {
  const lines = ["## How it was tested", ""];
  for (const gate of gates) {
    lines.push(`- \`${gate.cmd}\`: ${gate.ok ? "passed" : "FAILED"} (${gate.seconds.toFixed(1)}s)`);
  }
  lines.push("- Local preflight diff audit: passed");
  if (warnings.length > 0) {
    lines.push("");
    lines.push("<!-- Preflight reminders before opening PR:");
    for (const w of warnings) {
      lines.push(`- ${w}`);
    }
    lines.push("-->");
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { base: "origin/dev", fullTests: false, noTests: false, diffOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--base" && argv[i + 1]) {
      opts.base = argv[++i];
    } else if (arg === "--full-tests") {
      opts.fullTests = true;
    } else if (arg === "--no-tests") {
      opts.noTests = true;
    } else if (arg === "--diff-only") {
      opts.diffOnly = true;
    }
  }
  return opts;
}

function getChangedFilesAndAddedLines(repoRoot, baseRef) {
  const git = (args) =>
    execFileSync("git", args, {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });

  const trackedChanged = git(["diff", "--merge-base", "--name-only", baseRef])
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const untracked = git(["ls-files", "--others", "--exclude-standard"])
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

  const changedFiles = Array.from(new Set([...trackedChanged, ...untracked])).sort();
  const diffText = git(["diff", "--merge-base", "--unified=0", baseRef]);
  const addedLinesByFile = parseAddedLinesFromDiff(diffText);

  for (const rel of untracked) {
    if (!/\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonc|sql|md|yml|yaml|sh|css|html)$/i.test(rel)) continue;
    const abs = resolve(repoRoot, rel);
    if (!existsSync(abs)) continue;
    const content = readFileSync(abs, "utf8");
    addedLinesByFile.set(
      rel,
      content.split("\n").map((text, idx) => ({ line: idx + 1, text }))
    );
  }

  return { changedFiles, addedLinesByFile };
}

function runGate(repoRoot, cmdLabel, bin, args) {
  const start = Date.now();
  console.log(`\n[preflight] Running: ${cmdLabel}`);
  const res = spawnSync(bin, args, { cwd: repoRoot, stdio: "inherit" });
  const seconds = (Date.now() - start) / 1000;
  return { cmd: cmdLabel, ok: res.status === 0, seconds, status: res.status ?? 1 };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(fileURLToPath(import.meta.url), "../..");
  const opts = parseArgs(process.argv.slice(2));

  const { changedFiles, addedLinesByFile } = getChangedFilesAndAddedLines(repoRoot, opts.base);
  const wranglerPath = resolve(repoRoot, "wrangler.jsonc");
  const wranglerText = existsSync(wranglerPath) ? readFileSync(wranglerPath, "utf8") : "";
  const audit = auditChangedDiff({ changedFiles, addedLinesByFile, wranglerText });

  console.log(`[preflight] Changed files vs ${opts.base}: ${changedFiles.length}`);
  if (audit.warnings.length > 0) {
    console.log("\n[preflight] Advisory reminders:");
    for (const w of audit.warnings) console.log(`  ! ${w}`);
  }
  if (audit.errors.length > 0) {
    console.error("\n[preflight] Standing-rule errors (fix before pushing):");
    for (const e of audit.errors) console.error(`  x ${e}`);
    process.exit(1);
  }
  console.log("[preflight] Diff audit: 0 errors");

  const gates = [];
  if (!opts.diffOnly) {
    const plan = [
      { label: "npm run lint", bin: "npm", args: ["run", "lint"] },
      { label: "npm run typecheck", bin: "npm", args: ["run", "typecheck"] },
      { label: "npm run design:drift", bin: "npm", args: ["run", "design:drift"] },
    ];
    if (!opts.noTests) {
      const hasGlobalTrigger = changedFiles.some((f) => FULL_TEST_TRIGGER_RE.test(f));
      if (opts.fullTests) {
        plan.push({ label: "npm run test:ci", bin: "npm", args: ["run", "test:ci"] });
      } else if (hasGlobalTrigger) {
        const changedTests = changedFiles.filter((f) => /\.test\.(?:ts|tsx|mjs|js)$/.test(f));
        if (changedTests.length > 0) {
          plan.push({
            label: `npx vitest run (${changedTests.length} changed test files)`,
            bin: "npx",
            args: ["vitest", "run", ...changedTests],
          });
        }
      } else {
        plan.push({
          label: `npx vitest run --changed ${opts.base}`,
          bin: "npx",
          args: ["vitest", "run", "--changed", opts.base, "--passWithNoTests"],
        });
      }
    }

    for (const step of plan) {
      const result = runGate(repoRoot, step.label, step.bin, step.args);
      gates.push(result);
      if (!result.ok) {
        console.error(`\n[preflight] FAILED at: ${step.label} (exit ${result.status})`);
        process.exit(result.status);
      }
    }
  }

  console.log("\n---------------- PR PROOF BLOCK ----------------");
  console.log(formatHowItWasTested({ gates, warnings: audit.warnings }));
  console.log("------------------------------------------------");
}
