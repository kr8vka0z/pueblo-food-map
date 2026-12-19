/**
 * Pure, deterministic venue summary, `<title>`, meta description, and nearby-venue
 * builders shared by SSR pages, JSON-LD (`venueSchema.ts`), and client components.
 *
 * Truth rules:
 * - "Free" wording only for `FREE_CATEGORIES`.
 * - No eligibility, ID, income, or immigration claims, ever.
 * - Mention SNAP/WIC only when `=== true` (never claim "does not accept").
 * - Never read untrusted `hours_irregular.note` or emit `PLACEHOLDER_ADDRESS`.
 * - Never use `new Date()` or `Intl` so server and client outputs match identically.
 */

import type { DayKey, IrregularSchedule, Venue, WeeklyHours } from "@/types/venue";
import { DISPLAY_DAY_KEYS, formatSlot, slotToIsoTimes } from "@/lib/hours";
import { haversineMiles } from "@/lib/distance";
import { t, type Locale } from "@/lib/i18n";
import { SITE_NAME } from "@/lib/site";

/** Categories described as free in summaries and JSON-LD `isAccessibleForFree`. */
export const FREE_CATEGORIES: ReadonlySet<Venue["category"]> = new Set([
  "pantry",
  "meal_site",
  "garden",
  "edible_landscape",
]);

/** Placeholder stored when OSM lacked an address; replaced with coordinates in UI and omitted in prose. */
export const PLACEHOLDER_ADDRESS = "Address not in OpenStreetMap";

export function displayAddress(venue: Venue): string {
  return venue.address === PLACEHOLDER_ADDRESS ? `${venue.lat}, ${venue.lng}` : venue.address;
}

/**
 * Extracts the city name from a free-text address, or null if ambiguous/absent.
 * `venueSchema.ts` uses this directly to omit `addressLocality` on null rather
 * than emitting the "Pueblo County" fallback string.
 */
export function parseVenueCityCore(address: string): string | null {
  const parts = address
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Require `stateIdx > 1` so "Street Name, CO" isn't misread as city="Street Name".
  const stateIdx = parts.findIndex((p) => /^CO(\s+\d{5}(-\d{4})?)?$/.test(p));
  if (stateIdx > 1) {
    const city = parts[stateIdx - 1];
    if (city) return city;
  }

  // No "CO" segment: treat trailing "City [zip]" as city only when preceded by a street segment.
  if (parts.length >= 2) {
    const last = parts[parts.length - 1];
    const cityZip = last.match(/^([A-Za-z][A-Za-z .]*?)\s+\d{5}(-\d{4})?$/);
    if (cityZip) return cityZip[1].trim();
    if (/^[A-Za-z][A-Za-z .]*$/.test(last) && last.toUpperCase() !== "CO") {
      return last;
    }
  }

  return null;
}

/** `parseVenueCityCore` with a localized "Pueblo County" fallback for display copy. */
export function parseVenueCity(address: string, locale: Locale = "en"): string {
  return parseVenueCityCore(address) ?? t("summary.cityFallback", locale);
}

const MAX_TITLE_LENGTH = 70;
// Matches layout.tsx's `title.template` ("%s · Pueblo Food Map").
const BRAND_SUFFIX = ` · ${SITE_NAME}`;

/** Builds a venue `<title>` within 70 chars (including brand suffix), never truncating `venue.name`. */
export function buildVenueTitle(venue: Venue, locale: Locale = "en"): string {
  const city = parseVenueCity(venue.address, locale);
  const connector = t("summary.title.in", locale);
  const categoryFull = t(`category.full.${venue.category}`, locale);
  const categoryShort = t(`summary.title.category.${venue.category}`, locale);
  const snap = venue.accepts_snap === true ? t("summary.title.acceptsSnap", locale) : null;

  const candidates = [
    ...(snap
      ? [`${venue.name}, ${city}, CO: ${snap}`, `${venue.name}, ${city}: ${snap}`, `${venue.name}, ${city}: SNAP/EBT`]
      : []),
    `${venue.name} – ${categoryFull} ${connector} ${city}, CO`,
    `${venue.name} – ${categoryShort} ${connector} ${city}, CO`,
    `${venue.name} ${connector} ${city}, CO`,
    venue.name,
  ];

  for (const candidate of candidates) {
    if (candidate.length + BRAND_SUFFIX.length <= MAX_TITLE_LENGTH) return candidate;
  }
  return venue.name;
}

function groupWeeklyHours(
  hours: WeeklyHours,
  locale: Locale,
): { days: DayKey[]; label: string }[] {
  const dayLabels: { day: DayKey; label: string }[] = [];
  for (const day of DISPLAY_DAY_KEYS) {
    const slots = hours[day];
    if (!slots || slots.length === 0) continue;
    // Sort slots chronologically because Plentiful data sometimes lists a day's slots out of order.
    const sorted = [...slots].sort(
      (a, b) => (slotToIsoTimes(a)?.opens ?? "") .localeCompare(slotToIsoTimes(b)?.opens ?? ""),
    );
    const label = sorted.map((s) => localizedSlot(s, locale)).join(` ${t("summary.and", locale)} `);
    dayLabels.push({ day, label });
  }

  const groups: { days: DayKey[]; label: string }[] = [];
  for (const entry of dayLabels) {
    const last = groups[groups.length - 1];
    const prevDay = last?.days[last.days.length - 1];
    const isConsecutive =
      prevDay !== undefined &&
      DISPLAY_DAY_KEYS.indexOf(entry.day) === DISPLAY_DAY_KEYS.indexOf(prevDay) + 1;
    if (last && last.label === entry.label && isConsecutive) {
      last.days.push(entry.day);
    } else {
      groups.push({ days: [entry.day], label: entry.label });
    }
  }
  return groups;
}

// Localize the English-only "Open 24 hours" literal returned by `formatSlot()`.
function localizedSlot(slot: string, locale: Locale): string {
  const formatted = formatSlot(slot);
  return formatted === "Open 24 hours" ? t("hours.open24", locale) : formatted;
}

function formatWeeklyGroup(group: { days: DayKey[]; label: string }, locale: Locale): string {
  const open24Label = t("hours.open24", locale);
  if (group.days.length === 7 && group.label === open24Label) {
    return t("summary.hours.open24EveryDay", locale);
  }

  let dayPhrase: string;
  if (group.days.length === 7) {
    dayPhrase = t("summary.day.everyDay", locale);
  } else if (group.days.length === 1) {
    dayPhrase = t(`summary.day.${group.days[0]}`, locale);
  } else {
    dayPhrase = t("summary.day.range", locale, {
      start: t(`summary.day.full.${group.days[0]}`, locale),
      end: t(`summary.day.full.${group.days[group.days.length - 1]}`, locale),
    });
  }
  return `${dayPhrase}, ${group.label}`;
}

// "last" uses a lowercase summary-only key because `hours.irregular.ordinal.last` is capitalized.
function ordinalWord(ordinal: 1 | 2 | 3 | 4 | 5 | "last", locale: Locale): string {
  return ordinal === "last" ? t("summary.ordinal.last", locale) : t(`hours.irregular.ordinal.${ordinal}`, locale);
}

// Intentionally ignores `entry.note` and `recurrence: "other"` (untrusted admin prose).
function describeIrregularEntry(entry: IrregularSchedule, locale: Locale): string {
  const timesLabel = entry.slots.map((s) => localizedSlot(s, locale)).join(` ${t("summary.and", locale)} `);

  if (entry.recurrence === "monthly_ordinal" && entry.weekday && entry.ordinal) {
    const phrase = t("summary.hours.monthlyOrdinal", locale, {
      ordinal: ordinalWord(entry.ordinal, locale),
      weekdayFull: t(`summary.day.full.${entry.weekday}`, locale),
    });
    return timesLabel ? `${phrase}, ${timesLabel}` : phrase;
  }
  if (entry.recurrence === "monthly_date" && entry.day_of_month) {
    const phrase = t("summary.hours.monthlyDate", locale, { day: String(entry.day_of_month) });
    return timesLabel ? `${phrase}, ${timesLabel}` : phrase;
  }
  return "";
}

/** Combines weekly and irregular schedules into one localized hours sentence (also used by hub pages). */
export function buildHoursSentence(venue: Venue, locale: Locale): string | null {
  const segments: string[] = [];

  if (venue.hours_weekly) {
    for (const group of groupWeeklyHours(venue.hours_weekly, locale)) {
      segments.push(formatWeeklyGroup(group, locale));
    }
  }

  if (venue.hours_irregular) {
    for (const entry of venue.hours_irregular) {
      const described = describeIrregularEntry(entry, locale);
      if (described) segments.push(described);
    }
  }

  return segments.length > 0 ? t("summary.hours", locale, { schedule: segments.join("; ") }) : null;
}

function buildSnapWicSentence(venue: Venue, locale: Locale): string | null {
  if (venue.accepts_snap === true && venue.accepts_wic === true) {
    return t("summary.snapAndWic", locale);
  }
  if (venue.accepts_snap === true) return t("summary.snap", locale);
  if (venue.accepts_wic === true) return t("summary.wic", locale);
  return null;
}

// Uses i18n month keys instead of `Intl` to avoid server/client hydration mismatches.
function formatLastVerifiedMonth(raw: string, locale: Locale): string | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(raw);
  if (!match) return null;
  const monthNum = Number(match[2]);
  if (monthNum < 1 || monthNum > 12) return null;
  return `${t(`month.${monthNum}`, locale)} ${match[1]}`;
}

function buildLastVerifiedSentence(venue: Venue, locale: Locale): string | null {
  const month = formatLastVerifiedMonth(venue.last_verified, locale);
  return month ? t("summary.lastVerified", locale, { month }) : null;
}

function buildMainSentence(venue: Venue, locale: Locale, includeAddress: boolean): string {
  const what = t(`summary.what.${venue.category}`, locale);
  const isPlaceholder = venue.address === PLACEHOLDER_ADDRESS;

  if (!includeAddress || isPlaceholder) {
    const city = parseVenueCity(venue.address, locale);
    return t("summary.mainSentenceNoAddress", locale, { name: venue.name, what, city });
  }
  return t("summary.mainSentence", locale, { name: venue.name, what, address: venue.address });
}

export interface VenueSummaryOptions {
  /** Set false on venue pages where the header already displays the street address. */
  includeAddress?: boolean;
}

/** Ordered list of verified summary sentences for a venue (main, hours, SNAP/WIC, last verified). */
export function buildVenueSummary(
  venue: Venue,
  locale: Locale = "en",
  options: VenueSummaryOptions = {},
): string[] {
  const sentences: string[] = [];

  sentences.push(buildMainSentence(venue, locale, options.includeAddress ?? true));

  const hoursSentence = buildHoursSentence(venue, locale);
  if (hoursSentence) sentences.push(hoursSentence);

  const snapWicSentence = buildSnapWicSentence(venue, locale);
  if (snapWicSentence) sentences.push(snapWicSentence);

  const lastVerifiedSentence = buildLastVerifiedSentence(venue, locale);
  if (lastVerifiedSentence) sentences.push(lastVerifiedSentence);

  return sentences;
}

/** Precomputes EN/ES on-page summaries server-side so client bundles stay free of summary helpers. */
export function buildVenueSummaries(venue: Venue): Record<Locale, string> {
  return {
    en: buildVenueSummary(venue, "en", { includeAddress: false }).join(" "),
    es: buildVenueSummary(venue, "es", { includeAddress: false }).join(" "),
  };
}

/**
 * Accumulates whole summary sentences up to `maxLen` (skipping overlong middle
 * sentences so a long hours string doesn't crowd out a short SNAP/WIC sentence).
 */
export function buildVenueMetaDescription(
  venue: Venue,
  locale: Locale = "en",
  maxLen = 160,
): string {
  let sentences = buildVenueSummary(venue, locale);
  // Lead SNAP stores with their SNAP/WIC fact for search snippets.
  if (venue.accepts_snap === true) {
    const snapWic = buildSnapWicSentence(venue, locale);
    const key = venue.accepts_wic === true ? "summary.meta.snapAndWic" : "summary.meta.snap";
    sentences = [t(key, locale, { name: venue.name }), ...sentences.filter((s) => s !== snapWic)];
  }
  let result = "";
  for (const sentence of sentences) {
    const candidate = result ? `${result} ${sentence}` : sentence;
    if (candidate.length > maxLen) continue;
    result = candidate;
  }
  if (result) return result;

  const first = sentences[0] ?? "";
  return first.length <= maxLen ? first : first.slice(0, maxLen).replace(/\s+\S*$/, "");
}

export interface NearbyVenue {
  id: string;
  name: string;
  distanceMiles: number;
}

/** Returns up to `max` nearest published venues in the same category (computed server-side). */
export function nearbyVenues(venue: Venue, all: Venue[], max = 5): NearbyVenue[] {
  return all
    .filter((v) => v.id !== venue.id && v.category === venue.category)
    .map((v) => ({ id: v.id, name: v.name, distanceMiles: haversineMiles(venue, v) }))
    .sort((a, b) => a.distanceMiles - b.distanceMiles)
    .slice(0, max);
}
