"use client";

/**
 * BoxCheckinsAdminPanel — the check-in list on a blessing box's admin edit
 * screen (Blessing Boxes slice 2, Discovery C7/C9: "As the admin, I want to
 * hide any check-in or note after the fact"). Rendered only when
 * `venue.category === 'blessing_box'` (see
 * src/app/(site)/admin/venues/[id]/edit/page.tsx) — an
 * ordinary venue has no box_checkins rows to show.
 *
 * Shows EVERY check-in — hidden ones and 'problem' reports included, unlike
 * the public feed — since this is the one screen a 'problem' report is
 * meant to reach (see the checkins route handler's own header: problem
 * reports are admin-only, never public). Each row gets a Hide/Unhide toggle
 * calling POST /api/admin/box-checkins/[id]/visibility (that route's own
 * atomic db.batch() writes the flip AND its audit_log row together — this
 * component fires the request and, on success, redraws that one row from
 * the response's visibility/hidden_by/hidden_at, same as
 * HostAlertsAdminPanel; a router.refresh() would re-run the whole edit
 * page's D1 reads to change one badge).
 *
 * No permission levels (Kyle's decision) — any signed-in admin can toggle
 * any row; the audit_log entry IS the accountability record, not a role
 * check on this button.
 */

import { useId, useState } from "react";
import { parseAdminNeeds, type AdminCheckinRow } from "@/lib/blessingBoxes";
import { t } from "@/lib/i18n";
import { TIME_ZONE } from "@/lib/eventTime";
import { busyButtonProps } from "@/components/formClasses";
import { emptyStateClass, failureLineClass, secondaryButtonClass, tagClass } from "@/lib/adminCardStyles";

interface BoxCheckinsAdminPanelProps {
  checkins: AdminCheckinRow[];
}

// Exported: the photo card on the same page names a photo's check-in with
// these same words (PhotoReviewCard.tsx), so the two never disagree.
export const KIND_LABEL: Record<AdminCheckinRow["kind"], string> = {
  filled: "Filled",
  took: "Used the box",
  low: "Running low",
  empty: "Empty",
  problem: "Problem report",
};

// Pin Pueblo time so Workers SSR (UTC) and Pueblo browsers never disagree on hydration.
const dateFormatter = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE });
const HIDE_WORDS = ["Hide", "Saving…", "Unhide"];

type VisibilityFields = Pick<AdminCheckinRow, "visibility" | "hidden_by" | "hidden_at">;

export default function BoxCheckinsAdminPanel({ checkins }: BoxCheckinsAdminPanelProps) {
  const idPrefix = useId();
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [errorId, setErrorId] = useState<number | null>(null);
  // Per-row result of a successful toggle, laid over the server's rows.
  const [overrides, setOverrides] = useState<Record<number, VisibilityFields>>({});

  async function toggleVisibility(row: AdminCheckinRow) {
    // One check-in at a time: a second row's press would take over pendingId
    // and un-busy the first row while its request still runs.
    if (pendingId !== null) return;
    const nextVisibility = row.visibility === "visible" ? "hidden" : "visible";
    setPendingId(row.id);
    setErrorId(null);
    try {
      const res = await fetch(`/api/admin/box-checkins/${row.id}/visibility`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visibility: nextVisibility }),
      });
      if (res.status === 200) {
        const data = (await res.json()) as VisibilityFields;
        setOverrides((prev) => ({
          ...prev,
          [row.id]: { visibility: data.visibility, hidden_by: data.hidden_by, hidden_at: data.hidden_at },
        }));
        return;
      }
      setErrorId(row.id);
    } catch {
      setErrorId(row.id);
    } finally {
      setPendingId(null);
    }
  }

  if (checkins.length === 0) {
    return (
      <div className={emptyStateClass}>
        <p>No check-ins yet.</p>
        <p>They show up here when someone reports on this box from its card on the map.</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-[var(--color-bone-200)]">
      {checkins.map((serverRow) => {
        const row = { ...serverRow, ...overrides[serverRow.id] };
        // The button's name says which check-in it acts on ("Hide Filled
        // Sep 17, 2026, 12:00 PM") through aria-labelledby pointing at this
        // row's visible kind and date, never an aria-label built from text.
        const buttonId = `${idPrefix}-${row.id}-button`;
        const kindId = `${idPrefix}-${row.id}-kind`;
        const dateId = `${idPrefix}-${row.id}-date`;
        return (
          // #992 D2-16: the button at the row's right end at every width; a
          // full-width Hide under each check-in outweighed the check-in on a phone.
          <li key={row.id} className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--color-ink-700)]">
                <span id={kindId}>{KIND_LABEL[row.kind]}</span>
                {row.kind === "problem" && <span className={`ml-2 ${tagClass("attention")}`}>Admin only</span>}
                {row.visibility === "hidden" && <span className={`ml-2 ${tagClass("quiet")}`}>Hidden</span>}
              </p>
              <p className="text-xs text-[var(--color-ink-400)]">
                <span id={dateId} className="whitespace-nowrap tabular-nums">{dateFormatter.format(new Date(row.created_at))}</span>
                {row.hidden_by && ` · hidden by ${row.hidden_by}`}
              </p>
              {row.note && <p className="mt-1 text-sm text-[var(--color-ink-700)]">{row.note}</p>}
              {/* Needs labels come from the public card's i18n keys; this
                  panel is English-only (see dateFormatter), so always "en". */}
              {parseAdminNeeds(row.needs).length > 0 && (
                <p className="mt-1 text-xs text-[var(--color-ink-500)]">
                  Needs: {parseAdminNeeds(row.needs).map((k) => t(`box.needs.${k}`, "en")).join(", ")}
                </p>
              )}
              {errorId === row.id && (
                <p role="alert" className={`mt-1 ${failureLineClass}`}>
                  {row.visibility === "visible"
                    ? "The check-in was not hidden. Try again."
                    : "The check-in is still hidden. Try again."}
                </p>
              )}
            </div>
            {/* WHY busyButtonProps: keeps keyboard focus while ignoring presses during the request. */}
            <button
              id={buttonId}
              type="button"
              aria-labelledby={`${buttonId} ${kindId} ${dateId}`}
              onClick={() => {
                void toggleVisibility(row);
              }}
              {...busyButtonProps(pendingId === row.id)}
              className={`${secondaryButtonClass} shrink-0`}
            >
              {/* All three words in one grid cell, so the button keeps the width
                  of the longest and its edge does not jump while it works; the
                  unseen ones are aria-hidden. */}
              <span className="grid">
                {HIDE_WORDS.map((word) => {
                  const shown = word === (pendingId === row.id ? "Saving…" : row.visibility === "visible" ? "Hide" : "Unhide");
                  return (
                    <span key={word} aria-hidden={!shown || undefined} className={`[grid-area:1/1] ${shown ? "" : "invisible"}`}>
                      {word}
                    </span>
                  );
                })}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
