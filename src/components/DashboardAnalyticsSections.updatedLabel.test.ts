/**
 * The Dashboard's one "Updated" line (#992 slice C) names the day in Pueblo
 * time: the Worker runs in UTC, so an evening snapshot must not read as
 * "today" the morning after, nor a late-evening one as tomorrow.
 */

import { expect, test } from "vitest";
import { updatedLabel } from "@/components/DashboardAnalyticsSections";

test.each([
  // 3:59 AM Pueblo (MST, UTC-7) on Dec 18, read five minutes later.
  { at: "2026-12-18T10:59:00.000Z", now: "2026-12-18T11:04:00.000Z", label: "Updated today, 3:59 AM" },
  // 9 PM Pueblo on Dec 17 is already Dec 18 in UTC; read the next morning.
  { at: "2026-12-18T04:00:00.000Z", now: "2026-12-18T15:00:00.000Z", label: "Updated Dec 17, 9:00 PM" },
])("$at read at $now -> $label", ({ at, now, label }) => {
  expect(updatedLabel(at, Date.parse(now))).toBe(label);
});
