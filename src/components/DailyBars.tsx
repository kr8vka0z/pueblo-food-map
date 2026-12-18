/**
 * DailyBars — "Visitors per day" bar chart, plain SVG (#680's own "no chart
 * library" instruction). Must stay legible with up to 90 bars (the 90-day
 * period) on a ~360px phone screen (DESIGN.md "Viewport"): the bars stretch
 * to the card's width, and the only text is one line under them (first day,
 * busiest day's count, last day), never a label per bar.
 *
 * No "use client": a static <svg>, no interactivity.
 */

import { TIME_ZONE } from "@/lib/eventTime";

export interface DailyBarsPoint {
  /** A calendar day, "2026-12-12". */
  date: string;
  value: number;
}

export interface DailyBarsProps {
  points: readonly DailyBarsPoint[];
  emptyMessage: string;
}

const VIEW_WIDTH = 300;
const VIEW_HEIGHT = 60;
const GAP_RATIO = 0.2;

const COUNT_FORMAT = new Intl.NumberFormat("en-US");
const DAY_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: TIME_ZONE });

/** "2026-12-12" -> "Dec 12". WHY noon UTC: the point is a calendar day, not an instant; noon UTC is the same day in Pueblo, where midnight UTC would read as the day before. */
function dayLabel(date: string): string {
  const ms = Date.parse(`${date}T12:00:00Z`);
  return Number.isNaN(ms) ? date : DAY_FORMAT.format(ms);
}

export default function DailyBars({ points, emptyMessage }: DailyBarsProps) {
  if (points.length === 0) {
    return <p className="text-sm text-[var(--color-ink-500)]">{emptyMessage}</p>;
  }

  const peak = Math.max(...points.map((p) => p.value));
  const max = Math.max(peak, 1);
  const slot = VIEW_WIDTH / points.length;
  const barWidth = slot * (1 - GAP_RATIO);
  const first = dayLabel(points[0].date);
  const last = dayLabel(points[points.length - 1].date);

  return (
    <div>
      {/* preserveAspectRatio="none": the bars stretch to the card's width instead of a 320 px island in a wide card. */}
      <svg
        viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
        preserveAspectRatio="none"
        className="block h-16 w-full text-[var(--color-sage-500)]"
        role="img"
        aria-label={`Visitors per day, ${first} to ${last}, most in a day ${COUNT_FORMAT.format(peak)}`}
      >
        {points.map((p, i) => {
          const barHeight = (p.value / max) * VIEW_HEIGHT;
          return (
            <rect
              key={p.date}
              x={i * slot}
              y={VIEW_HEIGHT - barHeight}
              width={barWidth}
              height={Math.max(barHeight, p.value > 0 ? 1 : 0)}
              fill="currentColor"
            >
              {/* One string: React drops a <title> with several children from the
                  server HTML, so the client's copy no longer matched it (a
                  hydration error on every Dashboard load that had visitor numbers). */}
              <title>{`${p.date}: ${p.value}`}</title>
            </rect>
          );
        })}
      </svg>
      <p className="mt-1 flex justify-between gap-2 text-xs tabular-nums text-[var(--color-ink-500)]" aria-hidden="true">
        <span>{first}</span>
        <span>Most in a day: {COUNT_FORMAT.format(peak)}</span>
        <span>{last}</span>
      </p>
    </div>
  );
}
