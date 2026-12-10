import { describe, expect, it } from "vitest";
import {
  auditChangedDiff,
  checkWranglerStagingParity,
  formatHowItWasTested,
  parseAddedLinesFromDiff,
} from "./preflight.mjs";

describe("preflight helpers", () => {
  it("parses added lines with accurate new-file line numbers from unified=0 diffs", () => {
    const diff = [
      "diff --git a/src/app/page.tsx b/src/app/page.tsx",
      "--- a/src/app/page.tsx",
      "+++ b/src/app/page.tsx",
      "@@ -5,0 +6,2 @@",
      "+const a = 1;",
      "+const b = 2;",
    ].join("\n");
    expect(parseAddedLinesFromDiff(diff).get("src/app/page.tsx")).toEqual([
      { line: 6, text: "const a = 1;" },
      { line: 7, text: "const b = 2;" },
    ]);
  });

  it("checks wrangler.jsonc top-level vs env.staging parity and staging cron override", () => {
    const ok = JSON.stringify({
      vars: { PUBLIC_URL: "https://pueblofoodmap.com" },
      d1_databases: [{ binding: "ADMIN_DB" }],
      triggers: { crons: ["0 * * * *"] },
      env: {
        staging: {
          vars: { PUBLIC_URL: "https://dev.pueblofoodmap.com" },
          d1_databases: [{ binding: "ADMIN_DB" }],
          triggers: { crons: [] },
        },
      },
    });
    expect(checkWranglerStagingParity(ok)).toEqual([]);

    const bad = JSON.stringify({
      vars: { NEW_VAR: "1" },
      r2_buckets: [{ binding: "NEW_R2" }],
      triggers: { crons: ["0 * * * *"] },
      env: { staging: { vars: {}, r2_buckets: [] } },
    });
    const issues = checkWranglerStagingParity(bad);
    expect(issues).toHaveLength(3);
    expect(issues[0]).toContain("NEW_VAR");
    expect(issues[1]).toContain("NEW_R2");
    expect(issues[2]).toContain("triggers.crons");
  });

  it("flags raw JSON.stringify in dangerouslySetInnerHTML and warns on framework bumps", () => {
    const addedLinesByFile = new Map([
      ["src/app/page.tsx", [{ line: 12, text: "dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}" }]],
      ["package.json", [{ line: 29, text: '    "vinext": "1.5.0"' }]],
    ]);
    const res = auditChangedDiff({
      changedFiles: ["src/app/page.tsx", "package.json"],
      addedLinesByFile,
      wranglerText: "",
    });
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain("serializeJsonLd");
    expect(res.warnings.some((w) => w.includes("check-pages-serve.sh"))).toBe(true);
  });

  it("formats a ready-to-paste ## How it was tested proof block", () => {
    const md = formatHowItWasTested({
      gates: [{ cmd: "npm run lint", ok: true, seconds: 1.2 }],
      warnings: ["Check staging migrations"],
    });
    expect(md).toContain("## How it was tested");
    expect(md).toContain("`npm run lint`: passed (1.2s)");
    expect(md).toContain("Check staging migrations");
  });
});
