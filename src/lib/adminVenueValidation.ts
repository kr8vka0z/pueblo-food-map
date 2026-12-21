/**
 * Authoritative server-side validation for admin venue writes.
 * Collects all field errors in one pass so admins don't discover issues one
 * resubmit at a time; also closes gaps SQLite CHECK constraints leave open
 * (lat/lng bounds, parseable dates, hours JSON shapes, field length caps).
 */

import { categoryLabels } from "@/lib/categories";
import { DISPLAY_DAY_KEYS } from "@/lib/hours";
import { isValidEmail } from "@/lib/email";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import { isCoord } from "@/lib/mapBounds";
import type { IrregularSchedule, VenueCategory, WeeklyHours } from "@/types/venue";

const VALID_CATEGORIES = new Set(Object.keys(categoryLabels) as VenueCategory[]);
const VALID_DAY_KEYS: ReadonlySet<string> = new Set(DISPLAY_DAY_KEYS);
const VALID_RECURRENCES: ReadonlySet<string> = new Set(["monthly_ordinal", "monthly_date", "other"]);
const MAX_IRREGULAR_SCHEDULES = 12;

export type TriState = 0 | 1 | null;

/** Populated only when `category === "blessing_box"`. */
interface ValidatedBoxFields {
  hostName: string | null;
  hostNote: string | null;
  hostContact: string | null;
  mostNeeded: string | null;
  installedOn: string | null;
  removedOn: string | null;
}

export interface ValidatedVenueFields {
  name: string;
  category: VenueCategory;
  lat: number;
  lng: number;
  address: string;
  hoursWeeklyJson: string | null;
  hoursIrregularJson: string | null;
  acceptsSnap: TriState;
  acceptsWic: TriState;
  phone: string | null;
  email: string | null;
  url: string | null;
  notes: string | null;
  operator: string | null;
  source: string;
  lastVerified: string;
  outsideCounty: 0 | 1;
  box: ValidatedBoxFields | null;
}

export type ValidateCreateVenueResult =
  | { ok: true; fields: ValidatedVenueFields }
  | { ok: false; errors: Record<string, string> };

function optionalString(value: unknown, field: string, errors: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    errors[field] = "Must be text.";
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Optional trimmed string with a length cap (protects public bundle/D1 size). */
export function optionalStringCapped(
  value: unknown,
  field: string,
  max: number,
  errors: Record<string, string>,
): string | null {
  const s = optionalString(value, field, errors);
  if (s === null) return null;
  if (s.length > max) {
    errors[field] = `Must be ${max} characters or fewer.`;
    return null;
  }
  return s;
}

/** D1 tri-state convention: `null` = unknown, `0` = no, `1` = yes. */
function validateTriState(value: unknown, field: string, errors: Record<string, string>): TriState {
  if (value === undefined || value === null) return null;
  if (value === 0 || value === 1) return value;
  errors[field] = "Must be Unknown, Yes, or No.";
  return null;
}

/** Validates `hours_weekly` and serializes to JSON (`null` when empty, never `"{}"`). Shared with `publishVenues.ts`. */
export function validateHoursWeekly(value: unknown, errors: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    errors.hours_weekly = "Hours must be a weekly schedule object.";
    return null;
  }

  const cleaned: WeeklyHours = {};
  for (const [day, slots] of Object.entries(value as Record<string, unknown>)) {
    if (!VALID_DAY_KEYS.has(day)) {
      errors.hours_weekly = `Unknown day "${day}" in hours.`;
      return null;
    }
    if (!Array.isArray(slots) || slots.some((s) => typeof s !== "string" || s.trim().length === 0)) {
      errors.hours_weekly = `Hours for "${day}" must be a list of time ranges.`;
      return null;
    }
    cleaned[day as keyof WeeklyHours] = slots.map((s) => (s as string).trim());
  }

  return Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
}

/**
 * Validates `hours_irregular` and serializes to JSON (`null` when empty, never `"[]"`).
 * Required fields vary by `recurrence`: `monthly_ordinal` needs weekday+ordinal+slots,
 * `monthly_date` needs day_of_month(1–31)+slots, `other` needs a non-empty note.
 */
export function validateIrregularSchedule(value: unknown, errors: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) {
    errors.hours_irregular = "Irregular schedule must be a list.";
    return null;
  }
  if (value.length === 0) return null;
  if (value.length > MAX_IRREGULAR_SCHEDULES) {
    errors.hours_irregular = `No more than ${MAX_IRREGULAR_SCHEDULES} irregular schedule entries.`;
    return null;
  }

  const cleaned: IrregularSchedule[] = [];
  for (let i = 0; i < value.length; i++) {
    const raw = value[i];
    const label = `Irregular schedule entry ${i + 1}`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      errors.hours_irregular = `${label} must be an object.`;
      return null;
    }
    const entry = raw as Record<string, unknown>;

    const recurrence = entry.recurrence;
    if (typeof recurrence !== "string" || !VALID_RECURRENCES.has(recurrence)) {
      errors.hours_irregular = `${label} has an invalid recurrence.`;
      return null;
    }

    const slotsRaw = entry.slots;
    if (!Array.isArray(slotsRaw) || slotsRaw.some((s) => typeof s !== "string" || s.trim().length === 0)) {
      errors.hours_irregular = `${label}'s slots must be a list of time ranges.`;
      return null;
    }
    const slots = slotsRaw.map((s) => (s as string).trim());

    const cleanEntry: IrregularSchedule = { recurrence: recurrence as IrregularSchedule["recurrence"], slots };

    if (recurrence === "monthly_ordinal") {
      const weekday = entry.weekday;
      if (typeof weekday !== "string" || !VALID_DAY_KEYS.has(weekday)) {
        errors.hours_irregular = `${label} needs a valid weekday.`;
        return null;
      }
      const ordinal = entry.ordinal;
      if (ordinal !== 1 && ordinal !== 2 && ordinal !== 3 && ordinal !== 4 && ordinal !== 5 && ordinal !== "last") {
        errors.hours_irregular = `${label} needs a valid ordinal (1st-5th or last).`;
        return null;
      }
      if (slots.length === 0) {
        errors.hours_irregular = `${label} needs at least one time range.`;
        return null;
      }
      cleanEntry.weekday = weekday as IrregularSchedule["weekday"];
      cleanEntry.ordinal = ordinal;
    } else if (recurrence === "monthly_date") {
      const dayOfMonth = entry.day_of_month;
      if (typeof dayOfMonth !== "number" || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
        errors.hours_irregular = `${label} needs a day of month between 1 and 31.`;
        return null;
      }
      if (slots.length === 0) {
        errors.hours_irregular = `${label} needs at least one time range.`;
        return null;
      }
      cleanEntry.day_of_month = dayOfMonth;
    } else {
      // "other" — the note is the only required content (no computable date).
      const note = typeof entry.note === "string" ? entry.note.trim() : "";
      if (!note) {
        errors.hours_irregular = `${label} needs a note describing the schedule.`;
        return null;
      }
    }

    if (entry.note !== undefined) {
      if (typeof entry.note !== "string") {
        errors.hours_irregular = `${label}'s note must be text.`;
        return null;
      }
      const trimmedNote = entry.note.trim();
      if (trimmedNote.length > FIELD_LIMITS.IRREGULAR_SCHEDULE_NOTE) {
        errors.hours_irregular = `${label}'s note must be ${FIELD_LIMITS.IRREGULAR_SCHEDULE_NOTE} characters or fewer.`;
        return null;
      }
      if (trimmedNote.length > 0) cleanEntry.note = trimmedNote;
    }

    cleaned.push(cleanEntry);
  }

  return cleaned.length > 0 ? JSON.stringify(cleaned) : null;
}

function optionalDate(value: unknown, field: string, errors: Record<string, string>): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.trim().length === 0) return null;
  if (Number.isNaN(Date.parse(value.trim()))) {
    errors[field] = "Enter a valid date.";
    return null;
  }
  return value.trim();
}

/** Validates optional `blessing_boxes` fields (only invoked when `category === "blessing_box"`). */
export function validateBoxFields(body: Record<string, unknown>, errors: Record<string, string>): ValidatedBoxFields {
  return {
    // Boxes are read live from D1, so caps guard public box cards immediately.
    hostName: optionalStringCapped(body.host_name, "host_name", FIELD_LIMITS.SUGGEST_VENUE_NAME, errors),
    hostNote: optionalStringCapped(body.host_note, "host_note", FIELD_LIMITS.BOX_ADOPTER_NOTE, errors),
    hostContact: optionalStringCapped(body.host_contact, "host_contact", FIELD_LIMITS.SUGGEST_CONTACT, errors),
    mostNeeded: optionalStringCapped(body.most_needed, "most_needed", FIELD_LIMITS.BOX_CHECKIN_NOTE, errors),
    installedOn: optionalDate(body.installed_on, "installed_on", errors),
    removedOn: optionalDate(body.removed_on, "removed_on", errors),
  };
}

export function validateCreateVenuePayload(body: unknown): ValidateCreateVenueResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, errors: { _form: "Invalid request body." } };
  }
  const b = body as Record<string, unknown>;
  const errors: Record<string, string> = {};

  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) {
    errors.name = "Name is required.";
  } else if (name.length > FIELD_LIMITS.SUGGEST_VENUE_NAME) {
    errors.name = `Name must be ${FIELD_LIMITS.SUGGEST_VENUE_NAME} characters or fewer.`;
  }

  const category = typeof b.category === "string" ? (b.category as VenueCategory) : undefined;
  if (!category || !VALID_CATEGORIES.has(category)) {
    errors.category = "Select a valid category.";
  }

  // Reject numeric strings at the trust boundary rather than coercing them.
  const lat = b.lat;
  const latValid = isCoord(lat, 90);
  if (!latValid) errors.lat = "Latitude must be a number between -90 and 90.";

  const lng = b.lng;
  const lngValid = isCoord(lng, 180);
  if (!lngValid) errors.lng = "Longitude must be a number between -180 and 180.";

  const address = typeof b.address === "string" ? b.address.trim() : "";
  if (!address) {
    errors.address = "Address is required.";
  } else if (address.length > FIELD_LIMITS.SUGGEST_ADDRESS) {
    errors.address = `Address must be ${FIELD_LIMITS.SUGGEST_ADDRESS} characters or fewer.`;
  }

  const source = typeof b.source === "string" ? b.source.trim() : "";
  if (!source) {
    errors.source = "Source is required.";
  } else if (source.length > FIELD_LIMITS.ADMIN_VENUE_SOURCE) {
    errors.source = `Source must be ${FIELD_LIMITS.ADMIN_VENUE_SOURCE} characters or fewer.`;
  }

  const lastVerified = typeof b.last_verified === "string" ? b.last_verified.trim() : "";
  if (!lastVerified || Number.isNaN(Date.parse(lastVerified))) {
    errors.last_verified = "Enter a valid date.";
  }

  const hoursWeeklyJson = validateHoursWeekly(b.hours_weekly, errors);
  const hoursIrregularJson = validateIrregularSchedule(b.hours_irregular, errors);
  const acceptsSnap = validateTriState(b.accepts_snap, "accepts_snap", errors);
  const acceptsWic = validateTriState(b.accepts_wic, "accepts_wic", errors);

  const phone = optionalStringCapped(b.phone, "phone", FIELD_LIMITS.SUGGEST_CONTACT, errors);
  const email = optionalString(b.email, "email", errors);
  // Bound length before EMAIL_RE to avoid polynomial backtracking (ReDoS).
  if (email && email.length > FIELD_LIMITS.EMAIL) {
    errors.email = `Email must be ${FIELD_LIMITS.EMAIL} characters or fewer.`;
  } else if (email && !isValidEmail(email)) {
    errors.email = "Enter a valid email address.";
  }
  const url = optionalStringCapped(b.url, "url", FIELD_LIMITS.SUGGEST_CONTACT, errors);
  const notes = optionalStringCapped(b.notes, "notes", FIELD_LIMITS.SUGGEST_NOTES, errors);
  const operator = optionalStringCapped(b.operator, "operator", FIELD_LIMITS.SUGGEST_VENUE_NAME, errors);

  let outsideCounty: 0 | 1 = 0;
  if (b.outside_county === true || b.outside_county === 1) {
    outsideCounty = 1;
  } else if (b.outside_county !== undefined && b.outside_county !== false && b.outside_county !== 0) {
    errors.outside_county = "Must be true or false.";
  }

  const box = category === "blessing_box" ? validateBoxFields(b, errors) : null;

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    fields: {
      name,
      category: category as VenueCategory,
      lat: lat as number,
      lng: lng as number,
      address,
      hoursWeeklyJson,
      hoursIrregularJson,
      acceptsSnap,
      acceptsWic,
      phone,
      email,
      url,
      notes,
      operator,
      source,
      lastVerified,
      outsideCounty,
      box,
    },
  };
}
