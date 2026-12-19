/**
 * BarList — a labeled horizontal bar list (referrer groups, "most needed"
 * items), plain CSS width bars, no chart library (#680's own instruction).
 * Bar width is relative to the LARGEST value in the list unless the caller
 * passes `max`, so a single-item count list still reads as a full bar rather
 * than a sliver, while a share list (max 100) fills only to its real share.
 *
 * No "use client": static markup only.
 */

import Link from "next/link";
import { linkClass } from "@/lib/adminCardStyles";

// One grid for the whole list: name / track / value. WHY one grid with
// subgrid rows: the value column sizes to the WIDEST value in the list, so
// every track starts and ends on the same line and the bars share one scale
// ("220 visits" beside "52 visits" used to make the tracks 100 and 110 px).
// The name column: 112 px on a phone; from 640 up 40% of the row (never under
// 112). A longer name wraps onto a second line instead of being cut off:
// DESIGN.md says 320 must not cut anything off.
// ponytail: subgrid needs Chrome 117 / Safari 16; an older browser stacks
// name, bar and value in one column (still readable). Upgrade path if the
// owner's phone ever shows that: a per-list value width in `ch`.
const LIST_GRID = "grid grid-cols-[7rem_minmax(0,1fr)_max-content] sm:grid-cols-[max(7rem,40%)_minmax(0,1fr)_max-content] gap-x-2 gap-y-2";

export interface BarListItem {
  /** Stable key when two rows can share a label (e.g. duplicate box names or multiple "Removed place" entries). */
  id?: string;
  label: string;
  value: number;
  /** Pre-formatted for display (e.g. "12 visits") — falls back to the raw value when omitted. */
  displayValue?: string;
  /** A quiet second line under the name ("Nothing found"). WHY here and not in displayValue: the value column is as wide as its widest value, so a long value squeezes every bar in the list. */
  note?: string;
  /** Wraps the label in a link when set — added for #681's "most opened places" list, which links each place to its edit page. Every other caller omits this and keeps a plain label. */
  href?: string;
}

export interface BarListProps {
  items: readonly BarListItem[];
  emptyMessage: string;
  /** The value a full bar stands for. Share lists pass 100 so "17%" fills 17% of the track, not all of it. Defaults to the largest value. */
  max?: number;
}

export default function BarList({ items, emptyMessage, max }: BarListProps) {
  if (items.length === 0) {
    return <p className="text-sm text-[var(--color-ink-500)]">{emptyMessage}</p>;
  }

  const scale = max ?? Math.max(...items.map((i) => i.value), 1);
  // A linked name is a 48 tall tap area (mobile.md: touch targets), the link filling its cell.
  const linkCellClass = `${linkClass} flex min-h-12 items-center break-words text-sm`;

  return (
    <ul className={LIST_GRID}>
      {items.map((item, index) => (
        <li key={item.id ?? `${item.label}-${index}`} className="col-span-3 grid grid-cols-subgrid items-center">
          {item.href ? (
            item.href.startsWith("/") ? (
              <Link href={item.href} className={linkCellClass} title={item.label}>
                {item.label}
              </Link>
            ) : (
              <a href={item.href} className={linkCellClass} title={item.label}>
                {item.label}
              </a>
            )
          ) : (
            <span className="break-words text-sm text-[var(--color-ink-700)]" title={item.label}>
              {item.label}
              {item.note && <span className="block text-xs text-[var(--color-ink-500)]">{item.note}</span>}
            </span>
          )}
          <span className="h-2 overflow-hidden rounded-full bg-[var(--color-bone-100)]">
            <span
              className="block h-full rounded-full bg-[var(--color-sage-600)]"
              style={{ width: `${Math.min(Math.max((item.value / scale) * 100, item.value > 0 ? 4 : 0), 100)}%` }}
            />
          </span>
          <span className="whitespace-nowrap text-right text-sm tabular-nums text-[var(--color-ink-500)]">
            {item.displayValue ?? item.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
