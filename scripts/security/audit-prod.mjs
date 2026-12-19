// audit-prod.mjs — the required production-dependency CVE gate: `bun audit --prod`, minus the advisories in
// IGNORED below. Prints one line per remaining high/critical package ("- name (severity): urls") and exits 1 if any,
// 0 if none, 2 if bun audit itself failed (no usable report). Called by weekly-security-audit.yml's blocking step and
// by audit-fix.sh, so the check and the daily auto-fix job always agree.
// Test: the "ignore list" case in audit-fix.test.mjs.
import { spawnSync } from "node:child_process";

// Each entry is build-only: its whole chain is in vinext's build tooling, and no file from the chain is in the deployed
// Worker or the public assets (checked 2026-10-22: zero hits for any package of the chain in the dist/server and
// dist/client source maps, which do list the runtime packages such as react-dom, better-auth and vinext itself).
// Re-check that before adding anything here.
const IGNORED = new Set([
  // braces (high): vinext > vite-plugin-commonjs > vite-plugin-dynamic-import > fast-glob > micromatch > braces.
  // `braces *`: no patched version exists, so no override can fix it. Remove when vinext drops vite-plugin-commonjs
  // or a fixed braces reaches that chain (bun audit stops listing it under vinext).
  "GHSA-vfj7-8cjw-p6xm",
]);
// The other vinext build-only advisory, GHSA-px8p-9vwx-vf98 (fflate, vinext > @vercel/og > satori > fflate), is fixed
// by the `satori > fflate` override in package.json instead of being ignored here.

const res = spawnSync("bun", ["audit", "--prod", "--json"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
let report;
try {
  report = JSON.parse(res.stdout);
} catch {
  report = null;
}
if (
  !report ||
  typeof report !== "object" ||
  Array.isArray(report) ||
  (res.status !== 0 && Object.keys(report).length === 0) ||
  Object.values(report).some((entries) => !Array.isArray(entries))
) {
  console.error("audit-prod: bun audit returned no usable report");
  if (res.stderr) console.error(res.stderr.trim());
  process.exit(2);
}

const advisoryId = (a) => String(a?.url ?? "").split("/").pop();
const failing = [];
for (const [name, advisories] of Object.entries(report)) {
  const kept = advisories.filter(
    (a) => a && (a.severity === "high" || a.severity === "critical") && !IGNORED.has(advisoryId(a)),
  );
  if (!kept.length) continue;
  const sev = kept.some((a) => a.severity === "critical") ? "critical" : "high";
  const urls = [...new Set(kept.map((a) => a.url).filter(Boolean))];
  failing.push(`- ${name} (${sev}): ${urls.join(", ")}`);
}
if (failing.length) {
  console.log(failing.join("\n"));
  process.exit(1);
}
