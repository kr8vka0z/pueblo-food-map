/**
 * Venue open-status evaluation and slot/schedule formatters for weekly hours
 * (`hours_weekly`, caller local time) and monthly/irregular schedules
 * (`hours_irregular`, evaluated in `America/Denver`).
 */
import type { DayKey, IrregularSchedule, Venue, WeeklyHours } from "@/types/venue";

export type { DayKey };

export type OpenStatus =
  | { state: "open"; time: string }
  | { state: "opens_at"; time: string }
  | { state: "closed_today" }
  | { state: "no_hours" };

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/** Monday-first display order (distinct from Sunday-first `Date.getDay()` indices). */
export const DISPLAY_DAY_KEYS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const satisfies readonly DayKey[];

export function todayKey(): DayKey {
  return DAY_KEYS[new Date().getDay()];
}

function toMinutes(raw: string): number {
  const s = raw.trim();
  const twelveHour = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (twelveHour) {
    const h = parseInt(twelveHour[1] ?? "0", 10);
    const m = parseInt(twelveHour[2] ?? "0", 10);
    const period = (twelveHour[3] ?? "").toUpperCase();
    let hours24: number;
    if (period === "AM") {
      hours24 = h === 12 ? 0 : h;
    } else {
      hours24 = h === 12 ? 12 : h + 12;
    }
    return hours24 * 60 + m;
  }
  const [h, m] = s.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/** Parses 24h (`"09:00-17:00"`) or 12h Plentiful (`"10:30 AM - 12:00 PM"`) slots into minutes since midnight. */
function parseSlot(slot: string): { open: number; close: number } | null {
  let start: string | undefined;
  let end: string | undefined;

  const spaced = slot.split(" - ");
  if (spaced.length === 2) {
    start = spaced[0];
    end = spaced[1];
  } else {
    const parts = slot.split("-");
    if (parts.length < 2) return null;
    start = parts[0];
    end = parts.slice(1).join("-");
  }

  if (!start || !end) return null;
  const open = toMinutes(start);
  const close = toMinutes(end);
  if (isNaN(open) || isNaN(close)) return null;
  return { open, close };
}

export function computeOpenStatus(
  hours: WeeklyHours | undefined,
  now: Date = new Date(),
): OpenStatus {
  if (!hours) return { state: "no_hours" };

  const dayKey = DAY_KEYS[now.getDay()] as DayKey;
  const slots = hours[dayKey];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (!slots || slots.length === 0) {
    const hasAnyHours = DAY_KEYS.some((d) => {
      const s = hours[d];
      return s && s.length > 0;
    });
    return hasAnyHours ? { state: "closed_today" } : { state: "no_hours" };
  }

  // Sort ascending because some Plentiful entries list same-day slots in reverse order.
  const parsedSlots = slots
    .map((s) => parseSlot(s))
    .filter((p): p is { open: number; close: number } => p !== null)
    .sort((a, b) => a.open - b.open);

  for (const parsed of parsedSlots) {
    if (nowMinutes >= parsed.open && nowMinutes < parsed.close) {
      return { state: "open", time: formatTime(parsed.close) };
    }
  }

  for (const parsed of parsedSlots) {
    if (nowMinutes < parsed.open) {
      return { state: "opens_at", time: formatTime(parsed.open) };
    }
  }

  return { state: "closed_today" };
}

function formatTime(minutes: number): string {
  const hour = Math.floor(minutes / 60);
  const min = minutes % 60;
  // Normalize 24:00 (from OSM's "00:00-24:00") into 0–23 so midnight renders "12am", not "12pm".
  const h24 = hour % 24;
  const period = h24 >= 12 ? "pm" : "am";
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  const m = min > 0 ? `:${String(min).padStart(2, "0")}` : "";
  return `${h}${m}${period}`;
}

/** Formats a slot as `"9am – 5pm"` (or `"Open 24 hours"`), returning raw input on parse failure. */
export function formatSlot(slot: string): string {
  const parsed = parseSlot(slot);
  if (!parsed) return slot;
  if (parsed.close - parsed.open >= 24 * 60) return "Open 24 hours";
  return `${formatTime(parsed.open)} – ${formatTime(parsed.close)}`;
}

/** Converts a slot to ISO 8601 `"HH:MM"` strings for schema.org `OpeningHoursSpecification`. */
export function slotToIsoTimes(
  slot: string,
): { opens: string; closes: string } | null {
  const parsed = parseSlot(slot);
  if (!parsed) return null;
  const pad = (mins: number) =>
    `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  return { opens: pad(parsed.open), closes: pad(parsed.close) };
}

const DENVER_TZ = "America/Denver";

interface DenverDateTime {
  year: number;
  month: number;
  day: number;
  minutes: number;
}

// Single timezone conversion point; downstream math uses these Denver fields, with Date.UTC only as a carrier.
function getDenverDateTime(instant: Date): DenverDateTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: DENVER_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  // Normalize ICU h23 engines that format midnight as "24" instead of "00".
  const hour = get("hour") % 24;
  return { year: get("year"), month: get("month"), day: get("day"), minutes: hour * 60 + get("minute") };
}

function daysInMonthUTC(year: number, month: number): number {
  // Day 0 of next 0-indexed month = last day of 1-indexed `month`.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const DOW_INDEX: Record<DayKey, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: DayKey,
  ordinal: 1 | 2 | 3 | 4 | 5 | "last",
): number | null {
  const targetDow = DOW_INDEX[weekday];
  const dowOfFirst = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const firstOccurrence = 1 + ((targetDow - dowOfFirst + 7) % 7);
  const days = daysInMonthUTC(year, month);
  if (ordinal === "last") {
    return firstOccurrence + 7 * Math.floor((days - firstOccurrence) / 7);
  }
  const nth = firstOccurrence + 7 * (ordinal - 1);
  return nth <= days ? nth : null;
}

function resolveEntryDayInMonth(entry: IrregularSchedule, year: number, month: number): number | null {
  if (entry.recurrence === "monthly_ordinal") {
    if (!entry.weekday || !entry.ordinal) return null;
    return nthWeekdayOfMonth(year, month, entry.weekday, entry.ordinal);
  }
  if (entry.recurrence === "monthly_date") {
    if (!entry.day_of_month) return null;
    return entry.day_of_month <= daysInMonthUTC(year, month) ? entry.day_of_month : null;
  }
  return null;
}

/** Evaluates irregular schedules in Denver time; returns `"closed_today"` (never `"no_hours"`) on non-matching days. */
export function computeIrregularOpenStatus(
  schedules: IrregularSchedule[] | undefined,
  now: Date = new Date(),
): OpenStatus | null {
  if (!schedules || schedules.length === 0) return null;
  const denverNow = getDenverDateTime(now);

  let opensAtCandidate: number | null = null;
  for (const schedule of schedules) {
    const day = resolveEntryDayInMonth(schedule, denverNow.year, denverNow.month);
    if (day !== denverNow.day) continue;
    for (const slotStr of schedule.slots) {
      const parsed = parseSlot(slotStr);
      if (!parsed) continue;
      if (denverNow.minutes >= parsed.open && denverNow.minutes < parsed.close) {
        return { state: "open", time: formatTime(parsed.close) };
      }
      if (parsed.open > denverNow.minutes && (opensAtCandidate === null || parsed.open < opensAtCandidate)) {
        opensAtCandidate = parsed.open;
      }
    }
  }
  if (opensAtCandidate !== null) {
    return { state: "opens_at", time: formatTime(opensAtCandidate) };
  }
  return { state: "closed_today" };
}

/**
 * Combines weekly and irregular schedules into one status. A venue is `"no_hours"`
 * only when it has neither schedule kind.
 *
 * Deliberate timezone split: `computeOpenStatus` uses the caller's local clock
 * while `computeIrregularOpenStatus` pins to `America/Denver`; kept separate
 * on purpose rather than unifying.
 */
export function computeVenueOpenStatus(
  venue: Pick<Venue, "hours_weekly" | "hours_irregular">,
  now: Date = new Date(),
): OpenStatus {
  const weekly = computeOpenStatus(venue.hours_weekly, now);
  const irregular = computeIrregularOpenStatus(venue.hours_irregular, now);

  if (weekly.state === "open") return weekly;
  if (irregular?.state === "open") return irregular;
  if (weekly.state === "opens_at") return weekly;
  if (irregular?.state === "opens_at") return irregular;
  if (weekly.state === "closed_today" || irregular?.state === "closed_today") {
    return { state: "closed_today" };
  }
  return { state: "no_hours" };
}

export interface IrregularOccurrence {
  /** Denver calendar date fields (not a `Date`, to avoid re-interpreting via runtime timezone). */
  year: number;
  month: number;
  day: number;
  schedule: IrregularSchedule;
  slot: string;
}

const MAX_MONTHS_SCANNED = 14;

function compareOccurrenceDate(a: IrregularOccurrence, b: IrregularOccurrence): number {
  const aKey = a.year * 10000 + a.month * 100 + a.day;
  const bKey = b.year * 10000 + b.month * 100 + b.day;
  if (aKey !== bKey) return aKey - bKey;
  return (parseSlot(a.slot)?.open ?? 0) - (parseSlot(b.slot)?.open ?? 0);
}

/** Finds the earliest upcoming irregular occurrence at or after `now` (Denver time), ignoring `"other"` entries. */
export function nextIrregularOccurrence(
  schedules: IrregularSchedule[] | undefined,
  now: Date = new Date(),
): IrregularOccurrence | null {
  if (!schedules || schedules.length === 0) return null;
  const denverNow = getDenverDateTime(now);
  const todayKey = denverNow.year * 10000 + denverNow.month * 100 + denverNow.day;

  let best: IrregularOccurrence | null = null;

  for (const schedule of schedules) {
    if (!schedule.slots || schedule.slots.length === 0) continue;
    const sortedSlots = [...schedule.slots].sort(
      (a, b) => (parseSlot(a)?.open ?? 0) - (parseSlot(b)?.open ?? 0),
    );
    const firstSlot = sortedSlots[0];
    const firstSlotOpen = firstSlot !== undefined ? parseSlot(firstSlot)?.open : undefined;
    if (firstSlotOpen === undefined) continue;

    let year = denverNow.year;
    let month = denverNow.month;
    for (let i = 0; i < MAX_MONTHS_SCANNED; i++) {
      const day = resolveEntryDayInMonth(schedule, year, month);
      if (day !== null) {
        const dateKey = year * 10000 + month * 100 + day;
        // On today, only slots not yet started qualify as upcoming (already-open slots belong to `computeVenueOpenStatus`).
        const slot =
          dateKey > todayKey
            ? firstSlot
            : dateKey === todayKey
              ? sortedSlots.find((s) => (parseSlot(s)?.open ?? -1) >= denverNow.minutes)
              : undefined;
        if (slot !== undefined) {
          const candidate: IrregularOccurrence = { year, month, day, schedule, slot };
          if (best === null || compareOccurrenceDate(candidate, best) < 0) best = candidate;
          break;
        }
      }
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }

  return best;
}

/** Formats an `IrregularOccurrence` (e.g. `"Tue Oct 28, 11am"`) via a UTC carrier so local TZ cannot shift the day. */
export function formatIrregularOccurrence(
  occurrence: IrregularOccurrence,
  locale: "en" | "es" = "en",
): string {
  const carrier = new Date(Date.UTC(occurrence.year, occurrence.month - 1, occurrence.day));
  const dateLabel = new Intl.DateTimeFormat(locale === "es" ? "es-MX" : "en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(carrier);
  const parsed = parseSlot(occurrence.slot);
  const timeLabel = parsed ? formatTime(parsed.open) : occurrence.slot;
  return `${dateLabel}, ${timeLabel}`;
}

/** Describes an `IrregularSchedule` rule as prose; accepts `t` to keep `hours.ts` free of an `i18n.ts` import. */
export function describeIrregularSchedule(
  entry: IrregularSchedule,
  locale: "en" | "es",
  t: (key: string, locale: "en" | "es", vars?: Record<string, string>) => string,
): string {
  const slotsLabel = entry.slots.length > 0 ? entry.slots.map(formatSlot).join(", ") : "";

  let base: string;
  if (entry.recurrence === "monthly_ordinal" && entry.weekday && entry.ordinal) {
    const ordinalLabel = t(`hours.irregular.ordinal.${entry.ordinal}`, locale);
    const weekdayLabel = t(`day.${entry.weekday}`, locale);
    base = t("hours.irregular.monthlyOrdinal", locale, {
      ordinal: ordinalLabel,
      weekday: weekdayLabel,
      slots: slotsLabel,
    });
  } else if (entry.recurrence === "monthly_date" && entry.day_of_month) {
    base = t("hours.irregular.monthlyDate", locale, { day: String(entry.day_of_month), slots: slotsLabel });
  } else {
    return entry.note ?? "";
  }

  return entry.note ? `${base} — ${entry.note}` : base;
}
