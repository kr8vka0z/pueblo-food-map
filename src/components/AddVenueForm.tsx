"use client";

/**
 * AddVenueForm — client component for the admin "Add a place" / "Edit a
 * place" form (#254 create; edit mode added #255).
 *
 * Presentational + self-contained: owns all field state, client-side
 * validation, and the fetch call to the venues API. No auth/D1 in scope
 * here — the Better Auth gate (getAdminDb()) lives in the parent Server Component
 * (src/app/(site)/admin/venues/new/page.tsx or .../[id]/edit/page.tsx, same
 * pattern as AGENTS.md "Admin authentication"). This mirrors SuggestForm.tsx's
 * own form/route split. Its field, label, error, tick-box and save-row
 * classes come from formClasses.ts and its smaller buttons from
 * src/lib/adminCardStyles.ts, shared with the other admin forms (#926; the
 * public forms use PublicForm.tsx's). The save row is Cancel (a link that
 * saves nothing, back to where a save would land, off while a save runs)
 * then the submit, which stays the form's first submit button so Enter saves.
 *
 * ONE component serves both modes (#255 explicitly asked for this, not a
 * forked near-identical form) — create and edit submit the identical field
 * set and share every validation rule, so the only real difference is which
 * endpoint/method to call and what to say on the button. The optional
 * `venueId` prop is the mode switch: absent -> POST /api/admin/venues
 * (create); present -> PATCH /api/admin/venues/<venueId> (edit). Both modes
 * share the same success handling: redirect to `afterSaveHref` (the Places
 * list, or its To review filter after a hand-off) + router.refresh() so
 * the Server Component's venues query re-runs and the change is visible
 * immediately. `initialValues` (pre-#255) already covered pre-filling the
 * form; edit mode is just that same prop combined with `venueId`, wired by
 * the edit page (src/app/(site)/admin/venues/[id]/edit/page.tsx) via
 * src/lib/adminVenueForm.ts's mapVenueRowToFormValues().
 *
 * #259: an optional `submissionId` prop (create mode only) rides along in
 * the POST body so the create route can approve the originating
 * `public_submissions` row atomically with the venue insert — wired by
 * src/app/(site)/admin/venues/new/page.tsx when opened as `?submission=<id>`, with
 * initialValues supplied by src/lib/adminVenueForm.ts's
 * mapSubmissionPayloadToFormValues(). On success that path redirects back
 * to /admin/places?show=review&from=public (#675: /admin/submissions itself
 * is now a redirect, not a real page) instead of plain /admin/places, so
 * the admin lands back on the "To review" + "The public" filtered list
 * rather than the unfiltered venue list.
 *
 * #390/#674: an optional `proposalId` prop rides along in the body of
 * WHICHEVER mode this render is in (unlike `submissionId`, which is
 * create-only) so that mode's route can approve the originating
 * `change_proposals` row atomically with the venue write:
 *   - EDIT mode (#390): PATCH .../<venueId> approves a `link_health`
 *     proposal — wired by src/app/(site)/admin/venues/[id]/edit/page.tsx when
 *     opened as `?proposal=<id>`.
 *   - CREATE mode (#674): POST /api/admin/venues approves a genuinely-new
 *     `add` proposal, using ITS OWN id/source as the new venue's id/
 *     source_type rather than a fresh manual-<uuid> — wired by
 *     src/app/(site)/admin/venues/new/page.tsx when opened as `?proposal=<id>`,
 *     initialValues supplied by src/lib/adminVenueForm.ts's
 *     mapAddProposalToFormValues(). Never sent alongside `submissionId` —
 *     the two hand-offs (public submission vs. change-proposal) are
 *     mutually exclusive create paths.
 * On success either path redirects back to /admin/places?show=review (the
 * Places tab's "To review" filter — /admin/flags was folded into Places by
 * #674) instead of /admin/places.
 *
 * #265: `expectedUpdatedAt` (EDIT mode only) is the optimistic-concurrency
 * precondition — the row's `updated_at` as the edit page's own server-side
 * read saw it, sent back verbatim with every PATCH. A 409 with
 * `error: "conflict"` means another admin saved this venue first; the error
 * banner below shows the server's message plus a Reload button, and
 * deliberately does NOT reset `values` — the admin's unsaved edits stay on
 * screen so they can copy them out before reloading to see the other
 * admin's version.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ChevronDown } from "lucide-react";
import { categoryLabels } from "@/lib/categories";
import StaticLocationMap from "@/components/StaticLocationMap";
import AdminSegmented from "@/components/AdminSegmented";
import { DISPLAY_DAY_KEYS, type DayKey } from "@/lib/hours";
import { puebloDateKey } from "@/lib/eventTime";
import { FIELD_LIMITS } from "@/lib/fieldLimits";
import {
  ADMIN_PRIMARY_BUTTON,
  ADMIN_SECONDARY_BUTTON,
  busyButtonProps,
  cancelLinkProps,
  formUnderSaveBarClass,
  revealAboveSaveBar,
  checkboxClass,
  checkboxRowClass,
  errorClass,
  fieldGroupClass,
  hintClass,
  hintLineClass,
  inputBase,
  inputBorder,
  inputClass,
  labelClass,
  requiredMarkClass,
  saveBarClass,
  saveRowClass,
} from "@/components/formClasses";
import {
  dangerButtonClass,
  failureBoxClass,
  failureLineClass,
  focusRingClass,
  groupTitleClass,
  pickerOptionClass,
  secondaryButtonClass,
  sectionTitleClass,
} from "@/lib/adminCardStyles";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { EMAIL_RE } from "@/lib/email";
import { focusFirstProblem } from "@/lib/focusFirstProblem";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import AdminConfirm from "@/components/AdminConfirm";
import type { IrregularSchedule, VenueCategory, WeeklyHours } from "@/types/venue";

// ─── Types ──────────────────────────────────────────────────────────────────

type TriStateValue = "" | "1" | "0";
type HoursDraft = Record<DayKey, string>;

/**
 * One editable row of the "Monthly / irregular schedule" fieldset (#400).
 * Every field is a plain string/select value (form-draft shape, same
 * "loose strings, validated server-side" convention HoursDraft already
 * uses above) — buildHoursIrregular() below converts a list of these into
 * the IrregularSchedule[] the POST/PATCH body sends. `recurrence` starts
 * blank (not defaulted to "monthly_ordinal") so an admin must actively
 * pick a kind rather than silently submitting a half-filled ordinal row.
 */
export interface IrregularEntryDraft {
  recurrence: "" | IrregularSchedule["recurrence"];
  ordinal: "" | "1" | "2" | "3" | "4" | "5" | "last";
  weekday: "" | DayKey;
  dayOfMonth: string;
  /** Comma-separated time ranges — same convention as HoursDraft's per-day field. */
  slots: string;
  note: string;
}

/**
 * Shape returned by GET /api/admin/geocode (src/app/api/admin/geocode/route.ts).
 * Declared locally rather than imported from the route module: the route's
 * own validation is the authoritative trust boundary and this copy only
 * needs to describe an already-trusted response.
 */
interface GeocodeMatch {
  lat: number;
  lng: number;
  matchedAddress: string;
}

type GeocodeStatus = "idle" | "loading" | "found" | "no-match" | "multiple" | "error" | "no-address";
// The lookup results drawn as a field problem: red, with the alert icon.
const GEOCODE_PROBLEMS = new Set<GeocodeStatus>(["no-match", "error", "no-address"]);

export interface AddVenueFormValues {
  name: string;
  category: VenueCategory | "";
  address: string;
  lastVerified: string;
  lat: string;
  lng: string;
  hours: HoursDraft;
  /** Non-weekly (monthly-ordinal etc.) schedules (#400) — always ALONGSIDE `hours`, never a replacement. */
  hoursIrregular: IrregularEntryDraft[];
  acceptsSnap: TriStateValue;
  acceptsWic: TriStateValue;
  phone: string;
  email: string;
  url: string;
  operator: string;
  notes: string;
  source: string;
  outsideCounty: boolean;
  // Blessing-box-only fields (blessing_boxes table, migrations/0005) — only
  // ever read/sent when category === "blessing_box"; see handleSubmit.
  hostName: string;
  hostNote: string;
  hostContact: string;
  mostNeeded: string;
  installedOn: string;
  removedOn: string;
}

export interface AddVenueFormProps {
  /**
   * Optional initial field values. The form is otherwise fully
   * self-contained (owns its own state, fetch call, and redirect) — this
   * prop exists so a parent can render it pre-filled with sample data
   * (e.g. for a screenshot preview) without reaching into internal state.
   * Every key is optional; anything omitted falls back to the normal
   * empty/default value.
   */
  initialValues?: Partial<AddVenueFormValues>;
  /**
   * The mode switch (#255): omitted -> create mode (POST /api/admin/venues,
   * "Add place" button). Present -> edit mode (PATCH
   * /api/admin/venues/<venueId>, "Save changes" button). The edit page
   * always passes both this AND `initialValues` (the existing row); this
   * component does not fetch the row itself.
   */
  venueId?: string;
  /**
   * The `public_submissions` row id this create was reached FROM (#259):
   * set only when /admin/venues/new was opened via a review-queue
   * "Approve" link (?submission=<id>), never by the plain "Add place" flow.
   * Meaningful only in CREATE mode — ignored entirely in edit mode, since a
   * submission is only ever approved into a brand-new venue, never onto an
   * edit of an existing one. Threaded straight through to the POST body so
   * POST /api/admin/venues can flip that submission to `status='approved'`
   * in the SAME atomic batch as the venue insert (see that route's header).
   */
  submissionId?: number;
  /**
   * The `change_proposals` row id this edit was reached FROM (#390): set
   * only when /admin/venues/<id>/edit was opened via the flags queue's
   * link_health "Review & fix link" hand-off (?proposal=<id>). Meaningful
   * only in EDIT mode — ignored in create mode, mirror image of
   * `submissionId` above. Threaded straight through to the PATCH body so
   * PATCH /api/admin/venues/<id> can flip that proposal to
   * `status='approved'` in the SAME atomic batch as the venue update.
   */
  proposalId?: number;
  /**
   * #265 (optimistic concurrency): the row's `updated_at` as read by the
   * edit page's own server-side SELECT, at the moment this form loaded.
   * EDIT MODE ONLY — ignored in create mode (there is no existing row yet).
   * Sent back verbatim (byte-for-byte, no Date round-trip) as
   * `expectedUpdatedAt` in the PATCH body; PATCH /api/admin/venues/<id>
   * binds it into its UPDATE's `WHERE ... AND updated_at = ?` precondition
   * (see that route's own header) and rejects with 409 if another admin's
   * save landed first. Wired by src/app/(site)/admin/venues/[id]/edit/page.tsx
   * from the same `venue` row mapVenueRowToFormValues() already reads.
   */
  expectedUpdatedAt?: string;
  /** Default return URL for Cancel and plain Save (defaults to /admin/places; blessing boxes return to /admin/boxes). */
  defaultReturnHref?: string;
  /** Server-supplied Pueblo calendar day ("YYYY-MM-DD") for new venues so SSR and browser never disagree near midnight. */
  todayYmd?: string;
  /** A removed place (#992): every field disabled and no save row. */
  readOnly?: boolean;
}

type FieldErrorKey =
  | "name"
  | "category"
  | "address"
  | "last_verified"
  | "lat"
  | "lng"
  | "source"
  | "hours_weekly"
  | "hours_irregular"
  | "accepts_snap"
  | "accepts_wic"
  | "phone"
  | "email"
  | "url"
  | "operator"
  | "notes"
  | "outside_county"
  | "host_name"
  | "host_note"
  | "host_contact"
  | "most_needed"
  | "installed_on"
  | "removed_on";

type FieldErrors = Partial<Record<FieldErrorKey, string>>;

const VENUE_FIELD_ERROR_KEY: Partial<Record<keyof AddVenueFormValues, FieldErrorKey>> = {
  name: "name",
  category: "category",
  address: "address",
  lastVerified: "last_verified",
  lat: "lat",
  lng: "lng",
  source: "source",
  acceptsSnap: "accepts_snap",
  acceptsWic: "accepts_wic",
  phone: "phone",
  email: "email",
  url: "url",
  operator: "operator",
  notes: "notes",
  outsideCounty: "outside_county",
  hostName: "host_name",
  hostNote: "host_note",
  hostContact: "host_contact",
  mostNeeded: "most_needed",
  installedOn: "installed_on",
  removedOn: "removed_on",
};

function parseFieldErrors(data: unknown): FieldErrors | null {
  const raw = data && typeof data === "object" ? (data as { errors?: unknown }).errors : null;
  return raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length > 0 ? (raw as FieldErrors) : null;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const DAY_LABELS: Record<DayKey, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

// SNAP / WIC: a three-way choice, so a slider (#926 decision 10). Same
// values and order the old select had.
const TRI_STATE_OPTIONS: { value: TriStateValue; label: string }[] = [
  { value: "", label: "Unknown" },
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];

function emptyHoursDraft(): HoursDraft {
  const draft = {} as HoursDraft;
  for (const day of DISPLAY_DAY_KEYS) draft[day] = "";
  return draft;
}

// Pueblo calendar day (America/Denver): avoids defaulting "today" to tomorrow
// in UTC during Pueblo evenings.
function todayPuebloDate(): string {
  return puebloDateKey(Date.now());
}

function defaultValues(initialValues?: Partial<AddVenueFormValues>, todayYmd?: string): AddVenueFormValues {
  return {
    name: "",
    category: "",
    address: "",
    lastVerified: todayYmd ?? todayPuebloDate(),
    lat: "",
    lng: "",
    hours: emptyHoursDraft(),
    hoursIrregular: [],
    acceptsSnap: "",
    acceptsWic: "",
    phone: "",
    email: "",
    url: "",
    operator: "",
    notes: "",
    source: "Manual entry",
    outsideCounty: false,
    hostName: "",
    hostNote: "",
    hostContact: "",
    mostNeeded: "",
    installedOn: "",
    removedOn: "",
    ...initialValues,
  };
}

/** Comma-separated free text per day -> the WeeklyHours JSON shape, or undefined if every day is blank. */
function buildHoursWeekly(hours: HoursDraft): WeeklyHours | undefined {
  const result: WeeklyHours = {};
  for (const day of DISPLAY_DAY_KEYS) {
    const slots = hours[day]
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (slots.length > 0) result[day] = slots;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function emptyIrregularDraft(): IrregularEntryDraft {
  return { recurrence: "", ordinal: "", weekday: "", dayOfMonth: "", slots: "", note: "" };
}

/**
 * IrregularEntryDraft[] -> IrregularSchedule[], or undefined if every row is
 * incomplete/blank. Incomplete rows (a recurrence picked but a required
 * field left blank) are silently skipped, not surfaced as a client error —
 * same "server is the authoritative trust boundary" split this form's own
 * header documents for validateClient() vs. adminVenueValidation.ts; a
 * half-filled row here just doesn't make it into the payload, and the
 * server's own `errors.hours_irregular` message (rendered below the
 * fieldset) covers any shape it still rejects.
 */
function buildHoursIrregular(drafts: IrregularEntryDraft[]): IrregularSchedule[] | undefined {
  const result: IrregularSchedule[] = [];
  for (const d of drafts) {
    const slots = d.slots
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const note = d.note.trim();

    if (d.recurrence === "monthly_ordinal") {
      if (!d.weekday || !d.ordinal || slots.length === 0) continue;
      const ordinal = d.ordinal === "last" ? "last" : (Number(d.ordinal) as 1 | 2 | 3 | 4 | 5);
      result.push({
        recurrence: "monthly_ordinal",
        ordinal,
        weekday: d.weekday,
        slots,
        ...(note ? { note } : {}),
      });
    } else if (d.recurrence === "monthly_date") {
      const dayOfMonth = Number(d.dayOfMonth);
      if (!dayOfMonth || slots.length === 0) continue;
      result.push({ recurrence: "monthly_date", day_of_month: dayOfMonth, slots, ...(note ? { note } : {}) });
    } else if (d.recurrence === "other") {
      if (!note) continue;
      result.push({ recurrence: "other", slots, note });
    }
    // d.recurrence === "" (no kind picked yet) — skipped, same as above.
  }
  return result.length > 0 ? result : undefined;
}

function validateClient(values: AddVenueFormValues): FieldErrors {
  const errors: FieldErrors = {};
  if (!values.name.trim()) errors.name = "Name is required.";
  if (!values.category) errors.category = "Select a category.";
  if (!values.address.trim()) errors.address = "Address is required.";
  if (!values.lastVerified.trim()) errors.last_verified = "Enter a valid date.";

  // Empty coordinates point at the real next step, Find location (#992 D2-19).
  const lat = Number(values.lat);
  if (values.lat.trim() === "") errors.lat = "Press Find location, or type a latitude.";
  else if (Number.isNaN(lat) || lat < -90 || lat > 90) errors.lat = "Latitude must be a number between -90 and 90.";
  const lng = Number(values.lng);
  if (values.lng.trim() === "") errors.lng = "Press Find location, or type a longitude.";
  else if (Number.isNaN(lng) || lng < -180 || lng > 180) errors.lng = "Longitude must be a number between -180 and 180.";
  if (!values.source.trim()) errors.source = "Source is required.";
  if (values.email.trim() && !EMAIL_RE.test(values.email.trim())) {
    errors.email = "Enter a valid email address.";
  }
  return errors;
}

// ─── Component ──────────────────────────────────────────────────────────────

export default function AddVenueForm({
  initialValues,
  venueId,
  submissionId,
  proposalId,
  expectedUpdatedAt,
  defaultReturnHref = "/admin/places",
  todayYmd,
  readOnly = false,
}: AddVenueFormProps) {
  const router = useRouter();
  const isEditMode = venueId !== undefined;
  const [values, setValues] = useState<AddVenueFormValues>(() => defaultValues(initialValues, todayYmd));
  const [irregularKeys, setIrregularKeys] = useState(() => ({
    keys: values.hoursIrregular.map((_, i) => i),
    next: values.hoursIrregular.length,
  }));
  const [initialSnapshot] = useState(() => JSON.stringify(values));
  const leavingAfterSaveRef = useRef(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [status, setStatus] = useState<"idle" | "submitting" | "error">("idle");
  // #568 item 1: a 409 (edit refused — the venue is archived,
  // PATCH /api/admin/venues/[id]) carries a real, specific `message` the
  // admin needs to see — the generic "not saved, try again" line
  // below is actively misleading here, since retrying can never succeed.
  // null for every other error path, which keeps that generic copy.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // #265: PATCH's own `error` code string (e.g. "conflict"), read from the
  // same 409 body errorMessage above already parses — kept as a SEPARATE
  // field rather than string-matching errorMessage's prose, so the Reload
  // button below renders only for the optimistic-concurrency case, never
  // for #568's "archived" 409 (where reloading can't help; there's no
  // restore/edit path) or any other error.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // "The venue told us" (Venue Data Rebuild step 1): edit mode only, never
  // for a blessing box. Ticked, the PATCH pins the hours/contact fields this
  // save sets (all filled ones if none changed) as venue-confirmed, so no
  // automatic source can overwrite them. Not part of AddVenueFormValues: it
  // describes this one save, not the venue, so it always starts unticked.
  const [venueToldUs, setVenueToldUs] = useState(false);
  const [venueToldUsNote, setVenueToldUsNote] = useState("");
  const isDirty = JSON.stringify(values) !== initialSnapshot || venueToldUs || venueToldUsNote.trim() !== "";
  // #992: a header tab, Add place or Cancel asks first while there are changes (off while saving, like beforeunload).
  const guard = useUnsavedGuard(isDirty && status !== "submitting");
  const [geocodeStatus, setGeocodeStatus] = useState<GeocodeStatus>("idle");
  const [geocodeMessage, setGeocodeMessage] = useState("");
  const [geocodeCandidates, setGeocodeCandidates] = useState<GeocodeMatch[]>([]);
  // Copy Monday pressed while Monday is empty: says what to type instead.
  const [copyNeedsMonday, setCopyNeedsMonday] = useState(false);

  // #678: the Location section's static map redraws on a debounced copy of
  // lat/lng, not on every keystroke — typing "38.2" then "7" would otherwise
  // fire a wasted Mapbox image request for the intermediate "38.2" value.
  // 400ms mirrors a typical typing-pause debounce; short enough that "Find
  // location from address" (which sets both fields at once) still feels
  // immediate.
  const [debouncedCoords, setDebouncedCoords] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null,
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      const lat = Number(values.lat);
      const lng = Number(values.lng);
      setDebouncedCoords({
        lat: values.lat.trim() !== "" && Number.isFinite(lat) ? lat : null,
        lng: values.lng.trim() !== "" && Number.isFinite(lng) ? lng : null,
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [values.lat, values.lng]);

  // #926: after a Save with problems, focus (and so the scroll) goes to the
  // first box marked wrong, in page order, so the errors above the fold are
  // seen. Bumped on every refused save, so a second refusal moves focus again.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusTick, setErrorFocusTick] = useState(0);
  useEffect(() => {
    if (errorFocusTick > 0) focusFirstProblem(formRef.current);
  }, [errorFocusTick]);

  // Monthly schedule Remove (#926): focus goes to the Remove now in that
  // place (the next schedule), or to "+ Add monthly schedule" if none follows.
  const scheduleRemoveRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const addScheduleRef = useRef<HTMLButtonElement>(null);
  const findLocationRef = useRef<HTMLButtonElement>(null);
  const focusAfterScheduleRemove = useRef<number | null>(null);
  useEffect(() => {
    if (focusAfterScheduleRemove.current === null) return;
    const index = focusAfterScheduleRemove.current;
    focusAfterScheduleRemove.current = null;
    (scheduleRemoveRefs.current[index] ?? addScheduleRef.current)?.focus();
  }, [values.hoursIrregular.length]);

  // Warn before unloading the tab when the admin has unsaved edits (Vercel WIG).
  useEffect(() => {
    if (status === "submitting" || !isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      if (leavingAfterSaveRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty, status]);

  function validateFieldOnBlur(field: FieldErrorKey) {
    const all = validateClient(values);
    setErrors((prev) => {
      const msg = all[field];
      if (prev[field] === msg) return prev;
      const next = { ...prev };
      if (msg) next[field] = msg;
      else delete next[field];
      return next;
    });
  }

  function clearFieldError(field: FieldErrorKey | undefined) {
    if (!field) return;
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function setField<K extends keyof AddVenueFormValues>(key: K, value: AddVenueFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
    clearFieldError(VENUE_FIELD_ERROR_KEY[key]);
  }

  function setHourDay(day: DayKey, value: string) {
    if (day === "mon") setCopyNeedsMonday(false);
    setValues((prev) => ({ ...prev, hours: { ...prev.hours, [day]: value } }));
    clearFieldError("hours_weekly");
  }

  // #992 D2-11: the same text in every day box, exactly as if typed by hand,
  // so the saved hours go through the same buildHoursWeekly() as ever.
  function copyMondayToEveryDay() {
    if (!values.hours.mon.trim()) {
      setCopyNeedsMonday(true);
      return;
    }
    setValues((prev) => {
      const hours = { ...prev.hours };
      for (const day of DISPLAY_DAY_KEYS) hours[day] = prev.hours.mon;
      return { ...prev, hours };
    });
    clearFieldError("hours_weekly");
  }

  // ── Irregular schedule row editing (#400) ────────────────────────────────
  function addIrregularRow() {
    setIrregularKeys((prev) => ({ keys: [...prev.keys, prev.next], next: prev.next + 1 }));
    setValues((prev) => ({ ...prev, hoursIrregular: [...prev.hoursIrregular, emptyIrregularDraft()] }));
    clearFieldError("hours_irregular");
  }
  function removeIrregularRow(index: number) {
    focusAfterScheduleRemove.current = index;
    setIrregularKeys((prev) => ({ ...prev, keys: prev.keys.filter((_, i) => i !== index) }));
    setValues((prev) => ({ ...prev, hoursIrregular: prev.hoursIrregular.filter((_, i) => i !== index) }));
    clearFieldError("hours_irregular");
  }
  function setIrregularField<K extends keyof IrregularEntryDraft>(
    index: number,
    key: K,
    value: IrregularEntryDraft[K],
  ) {
    setValues((prev) => ({
      ...prev,
      hoursIrregular: prev.hoursIrregular.map((row, i) => (i === index ? { ...row, [key]: value } : row)),
    }));
    clearFieldError("hours_irregular");
  }

  /** Sets lat/lng from a chosen geocode match and clears any stale lat/lng field errors. */
  function applyGeocodeMatch(match: GeocodeMatch) {
    setValues((prev) => ({ ...prev, lat: String(match.lat), lng: String(match.lng) }));
    setErrors((prev) => {
      if (!prev.lat && !prev.lng) return prev;
      const next = { ...prev };
      delete next.lat;
      delete next.lng;
      return next;
    });
    setGeocodeCandidates([]);
    setGeocodeStatus("found");
    setGeocodeMessage(`Found: ${match.matchedAddress}`);
  }

  /**
   * Calls GET /api/admin/geocode with the current address field. Every
   * branch (0 matches, many matches, non-200, network failure) degrades to
   * an inline message rather than throwing — the lat/lng inputs stay
   * editable regardless, so a lookup failure never blocks adding a venue.
   */
  async function handleGeocode() {
    const q = values.address.trim();
    // One lookup at a time: a late answer must not land over a newer one.
    if (geocodeStatus === "loading") return;
    if (!q) {
      setGeocodeCandidates([]);
      setGeocodeStatus("no-address");
      setGeocodeMessage("Type the address above first, then press Find location.");
      return;
    }

    setGeocodeStatus("loading");
    setGeocodeMessage("Looking up…");
    setGeocodeCandidates([]);

    try {
      const res = await fetch(`/api/admin/geocode?q=${encodeURIComponent(q)}`);
      if (res.status !== 200) {
        setGeocodeStatus("error");
        setGeocodeMessage("Location lookup is unavailable right now. Enter coordinates below.");
        return;
      }
      const data = (await res.json()) as { matches: GeocodeMatch[] };

      if (data.matches.length === 0) {
        setGeocodeStatus("no-match");
        setGeocodeMessage("No match found. Check the address or enter coordinates below.");
      } else if (data.matches.length === 1) {
        applyGeocodeMatch(data.matches[0]);
      } else {
        setGeocodeStatus("multiple");
        setGeocodeCandidates(data.matches);
        setGeocodeMessage(`Found ${data.matches.length} possible matches. Choose one below.`);
      }
    } catch {
      setGeocodeStatus("error");
      setGeocodeMessage("Location lookup is unavailable right now. Enter coordinates below.");
    }
  }

  // Where a successful save lands, and where Cancel goes (#926: the same
  // place, so leaving a review hand-off either way returns to its list).
  // #259/#390/#674/#675: a create that approved a submission returns to the
  // Places tab's "To review" + "The public" filters (/admin/submissions is
  // now a redirect there, #675); either mode approving a change_proposals row
  // returns to the Places tab's plain "To review" filter (#674 folded
  // /admin/flags into Places), so the admin picks up the next pending item in
  // either case. Otherwise /admin/places: a venue-edit flow lands back on the
  // venue list, not the Dashboard at /admin.
  const afterSaveHref =
    !isEditMode && submissionId != null
      ? "/admin/places?show=review&from=public"
      : proposalId != null
        ? "/admin/places?show=review"
        : defaultReturnHref;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    // WHY here and not only on the button: the Save button is aria-disabled
    // while it works (it keeps focus), so the handler is what refuses a
    // second create or save, whatever path the submit came by (#926).
    if (status === "submitting") return;

    const clientErrors = validateClient(values);
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setErrorFocusTick((n) => n + 1);
      return;
    }

    setErrors({});
    setErrorMessage(null);
    setErrorCode(null);
    setStatus("submitting");

    const body = {
      name: values.name.trim(),
      category: values.category,
      lat: Number(values.lat),
      lng: Number(values.lng),
      address: values.address.trim(),
      source: values.source.trim(),
      last_verified: values.lastVerified,
      hours_weekly: buildHoursWeekly(values.hours),
      hours_irregular: buildHoursIrregular(values.hoursIrregular),
      accepts_snap: values.acceptsSnap === "" ? null : Number(values.acceptsSnap),
      accepts_wic: values.acceptsWic === "" ? null : Number(values.acceptsWic),
      phone: values.phone.trim() || undefined,
      email: values.email.trim() || undefined,
      url: values.url.trim() || undefined,
      operator: values.operator.trim() || undefined,
      notes: values.notes.trim() || undefined,
      outside_county: values.outsideCounty ? 1 : 0,
      // Blessing-box-only fields: only sent when the admin picked that
      // category — the server (validateBoxFields, src/lib/adminVenueValidation.ts)
      // ignores these keys entirely for every other category anyway, but
      // omitting them here keeps an ordinary venue's request body identical
      // to what it was before this feature existed.
      ...(values.category === "blessing_box"
        ? {
            host_name: values.hostName.trim() || undefined,
            host_note: values.hostNote.trim() || undefined,
            host_contact: values.hostContact.trim() || undefined,
            most_needed: values.mostNeeded.trim() || undefined,
            installed_on: values.installedOn || undefined,
            removed_on: values.removedOn || undefined,
          }
        : {}),
      // #259: only ever sent on a fresh create reached from the review
      // queue — never in edit mode (submissionId is meaningless there; see
      // this prop's own doc comment above).
      ...(!isEditMode && submissionId != null ? { submissionId } : {}),
      // #390/#674: sent in WHICHEVER mode this render is in — see this
      // prop's own doc comment above for why it's no longer edit-only.
      ...(proposalId != null ? { proposalId } : {}),
      // #265: the optimistic-concurrency precondition — see this prop's own
      // doc comment above. Edit mode only; sent verbatim, no reformatting.
      ...(isEditMode && expectedUpdatedAt != null ? { expectedUpdatedAt } : {}),
      ...(isEditMode && venueToldUs && values.category !== "blessing_box"
        ? { venueToldUs: true, venueToldUsNote: venueToldUsNote.trim() }
        : {}),
    };

    // Create POSTs /api/admin/venues (201 on success); edit PATCHes
    // /api/admin/venues/<venueId> (200 on success) — see this component's
    // header for why one function/component covers both instead of two
    // near-identical submit paths.
    const endpoint = isEditMode ? `/api/admin/venues/${venueId}` : "/api/admin/venues";
    const method = isEditMode ? "PATCH" : "POST";
    const successStatus = isEditMode ? 200 : 201;

    try {
      const res = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (res.status === successStatus) {
        leavingAfterSaveRef.current = true;
        router.push(afterSaveHref);
        router.refresh();
        return;
      }

      if (res.status === 422) {
        const data = (await res.json().catch(() => null)) as { errors?: unknown; message?: string } | null;
        const fieldErrors = parseFieldErrors(data);
        if (fieldErrors) {
          setErrors(fieldErrors);
          setStatus("idle");
          setErrorFocusTick((n) => n + 1);
          return;
        }
        if (typeof data?.message === "string" && data.message) setErrorMessage(data.message);
        failSave();
        return;
      }

      if (res.status === 409) {
        const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
        setErrorMessage(data?.message ?? "This place can’t be edited right now.");
        setErrorCode(data?.error ?? null);
        failSave();
        return;
      }

      failSave();
    } catch {
      failSave();
    }
  }

  // The red box is at the top of the form, often screens above the save bar
  // that was pressed: focus and scroll go to it, or the press looks like nothing.
  function failSave() {
    setStatus("error");
    setErrorFocusTick((n) => n + 1);
  }

  // Informational-emphasis tones per DESIGN.md's Do's/Don'ts: sage for a calm
  // positive confirmation (same hue as the "Show details" / operator-link
  // convention), clay for "didn't work, here's guidance" (the same role clay
  // already plays in VenueListView) — never red, since
  // these never block submission the way a field validation error does.
  // A lookup that found nothing is a problem with the address, so it reads
  // like the field errors around it (errorClass); the rest is a quiet note.
  const geocodeToneClass: Record<GeocodeStatus, string> = {
    // idle and loading match errorClass's mt-1, so pressing Find location moves nothing.
    idle: "mt-1",
    loading: "mt-1",
    found: "mt-2 text-sm text-[var(--color-sage-600)]",
    "no-match": errorClass,
    multiple: "mt-2 text-sm text-[var(--color-ink-500)]",
    error: errorClass,
    "no-address": errorClass,
  };
  const requiredMark = (
    <span aria-hidden className={requiredMarkClass}>
      {" "}
      *
    </span>
  );

  // Hours and Benefits: plain sections for an ordinary place, folded behind
  // a closed disclosure for a Blessing Box, where they are rarely needed.
  const hoursAndBenefits = (
    <>
      <FormSection id="venue-section-hours" title="Hours">
        {/* #992 D2-11: one example here, the day boxes empty. A grey example in
            every box made a new place look as if it already opened 9 to 5. */}
        <p id="venue-hours-example" className={hintLineClass}>
          Type each day&rsquo;s hours, like &ldquo;9:00 AM - 5:00 PM&rdquo;. Two opening times in one day: put a comma
          between them. Leave a day empty if it&rsquo;s closed or you don&rsquo;t know.
        </p>
        {/* One day per row at every width (#992): two columns read Mon | Tue, Wed | Thu.
            Under 30rem the name sits above its box: beside it, the box was too
            narrow for two opening times and cut the second one off. */}
        <div className="space-y-4">
          {DISPLAY_DAY_KEYS.map((day) => (
            <div
              key={day}
              className="grid grid-cols-1 gap-1 min-[30rem]:grid-cols-[6.5rem_minmax(0,1fr)] min-[30rem]:items-center min-[30rem]:gap-3"
            >
              <label htmlFor={`venue-hours-${day}`} className={labelClass.replace(" mb-1", "")}>
                {DAY_LABELS[day]}
              </label>
              <input
                type="text"
                id={`venue-hours-${day}`}
                name={`hours_${day}`}
                value={values.hours[day]}
                onChange={(e) => setHourDay(day, e.target.value)}
                aria-describedby="venue-hours-example"
                className={inputClass}
              />
            </div>
          ))}
        </div>
        <div>
          <button type="button" onClick={copyMondayToEveryDay} className={secondaryButtonClass}>
            Copy Monday to every day
          </button>
          {/* min-h-4: the line's room is kept while empty, so the fields below don't jump. */}
          <p aria-live="polite" className={`mt-1 min-h-4 ${hintLineClass}`}>
            {copyNeedsMonday ? "Type Monday’s hours first, then copy them." : ""}
          </p>
        </div>
        {errors.hours_weekly && <FieldError>{errors.hours_weekly}</FieldError>}

        {/* Monthly / irregular schedule (#400) — a repeatable row of plain
            selects/inputs, not a calendar picker. Stored ALONGSIDE hours_weekly,
            never replacing it — a venue (e.g. Lynn Gardens Baptist Church) can
            have both. */}
        <fieldset className="space-y-3">
          <legend className={`${groupTitleClass} mb-2`}>
            Monthly schedule <span className={hintClass}>(optional)</span>
          </legend>
          <p className={hintLineClass}>
            For a schedule the weekly hours above can&rsquo;t show, e.g. &ldquo;4th Tuesday of each month.&rdquo;
          </p>
          {values.hoursIrregular.map((row, i) => (
            <div key={irregularKeys.keys[i] ?? i} className={`space-y-2 ${fieldGroupClass}`}>
              <div className="flex items-center justify-between gap-2">
                <label
                  id={`irregular-label-${i}`}
                  htmlFor={`irregular-recurrence-${i}`}
                  className="text-xs text-[var(--color-ink-500)]"
                >
                  Schedule {i + 1}
                </label>
                {/* Named "Remove Schedule 2" from the visible label, so two
                    schedules' buttons can be told apart. */}
                <button
                  ref={(el) => {
                    scheduleRemoveRefs.current[i] = el;
                  }}
                  id={`irregular-remove-${i}`}
                  type="button"
                  aria-labelledby={`irregular-remove-${i} irregular-label-${i}`}
                  onClick={() => removeIrregularRow(i)}
                  className={secondaryButtonClass}
                >
                  Remove
                </button>
              </div>
              <select
                id={`irregular-recurrence-${i}`}
                value={row.recurrence}
                onChange={(e) => setIrregularField(i, "recurrence", e.target.value as IrregularEntryDraft["recurrence"])}
                className={inputClass}
              >
                <option value="">Select a kind…</option>
                <option value="monthly_ordinal">Weekday each month</option>
                <option value="monthly_date">Day of the month</option>
                <option value="other">Other</option>
              </select>

              {row.recurrence === "monthly_ordinal" && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label={`Schedule ${i + 1} ordinal`}
                    value={row.ordinal}
                    onChange={(e) => setIrregularField(i, "ordinal", e.target.value as IrregularEntryDraft["ordinal"])}
                    className={inputClass}
                  >
                    <option value="">1st, 2nd…</option>
                    <option value="1">1st</option>
                    <option value="2">2nd</option>
                    <option value="3">3rd</option>
                    <option value="4">4th</option>
                    <option value="5">5th</option>
                    <option value="last">Last</option>
                  </select>
                  <select
                    aria-label={`Schedule ${i + 1} weekday`}
                    value={row.weekday}
                    onChange={(e) => setIrregularField(i, "weekday", e.target.value as IrregularEntryDraft["weekday"])}
                    className={inputClass}
                  >
                    <option value="">Weekday…</option>
                    {DISPLAY_DAY_KEYS.map((day) => (
                      <option key={day} value={day}>
                        {DAY_LABELS[day]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {row.recurrence === "monthly_date" && (
                <input
                  type="number"
                  min={1}
                  max={31}
                  aria-label={`Schedule ${i + 1} day of month`}
                  value={row.dayOfMonth}
                  onChange={(e) => setIrregularField(i, "dayOfMonth", e.target.value)}
                  onWheel={(e) => e.currentTarget.blur()}
                  placeholder="Day of month (1-31)"
                  className={inputClass}
                />
              )}

              {/* Visible labels, named with the schedule's own label too
                  ("Schedule 1 Times"), so two schedules' boxes can be told apart. */}
              {(row.recurrence === "monthly_ordinal" || row.recurrence === "monthly_date") && (
                <div>
                  <label id={`irregular-slots-label-${i}`} htmlFor={`irregular-slots-${i}`} className={labelClass}>
                    Times
                  </label>
                  <input
                    type="text"
                    id={`irregular-slots-${i}`}
                    aria-labelledby={`irregular-label-${i} irregular-slots-label-${i}`}
                    aria-describedby={`irregular-slots-hint-${i}`}
                    value={row.slots}
                    onChange={(e) => setIrregularField(i, "slots", e.target.value)}
                    className={inputClass}
                  />
                  <p id={`irregular-slots-hint-${i}`} className={`mt-1 ${hintLineClass}`}>
                    Like &ldquo;11:00 AM - 12:00 PM&rdquo;.
                  </p>
                </div>
              )}

              {/* WHY not "(optional)" on Other: there the note is the schedule,
                  and a row without one is not saved (buildHoursIrregular). */}
              <div>
                <label id={`irregular-note-label-${i}`} htmlFor={`irregular-note-${i}`} className={labelClass}>
                  Note
                  {row.recurrence !== "other" && <span className={hintClass}> (optional)</span>}
                </label>
                <textarea
                  id={`irregular-note-${i}`}
                  aria-labelledby={`irregular-label-${i} irregular-note-label-${i}`}
                  aria-describedby={row.recurrence === "other" ? `irregular-note-hint-${i}` : undefined}
                  rows={2}
                  value={row.note}
                  onChange={(e) => setIrregularField(i, "note", e.target.value)}
                  maxLength={FIELD_LIMITS.IRREGULAR_SCHEDULE_NOTE}
                  className={`${inputClass} resize-y min-h-[56px]`}
                />
                {row.recurrence === "other" && (
                  <p id={`irregular-note-hint-${i}`} className={`mt-1 ${hintLineClass}`}>
                    Describe the schedule, like &ldquo;3rd weekend, call ahead&rdquo;.
                  </p>
                )}
              </div>
            </div>
          ))}
          <button ref={addScheduleRef} type="button" onClick={addIrregularRow} className={secondaryButtonClass}>
            + Add monthly schedule
          </button>
          {errors.hours_irregular && <FieldError>{errors.hours_irregular}</FieldError>}
        </fieldset>
      </FormSection>

      <FormSection id="venue-section-benefits" title="Benefits">
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <AdminSegmented
            name="venue-snap"
            legend="Accepts SNAP"
            legendClass={labelClass}
            options={TRI_STATE_OPTIONS}
            value={values.acceptsSnap}
            onChange={(v) => setField("acceptsSnap", v as TriStateValue)}
          />
          <AdminSegmented
            name="venue-wic"
            legend="Accepts WIC"
            legendClass={labelClass}
            options={TRI_STATE_OPTIONS}
            value={values.acceptsWic}
            onChange={(v) => setField("acceptsWic", v as TriStateValue)}
          />
        </div>
      </FormSection>
    </>
  );

  return (
    // #992 D2-10: six plain sections with one-word headings, 32 apart (space-y-6), no boxes.
    <form ref={formRef} onSubmit={handleSubmit} onFocus={isDirty ? revealAboveSaveBar : undefined} noValidate className={`space-y-6 ${formUnderSaveBarClass}`}>
      {/* A removed place is read-only: a disabled fieldset turns off every box, select and button inside it at once. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-6">
      {status === "error" && (
        // tabIndex -1: focusFirstProblem focuses it after a refused save.
        <div role="alert" tabIndex={-1} className={`${failureBoxClass} focus:outline-none`}>
          <p className={`${failureLineClass} font-medium`}>{errorMessage || "The place was not saved. Try again."}</p>
          {/* #265: a real reload, not router.refresh() — the admin needs the
              CURRENT venue row + a fresh expectedUpdatedAt from the server
              component, not just a client re-render. The form (and every
              field this admin typed) stays mounted and visible until they
              actually click this — nothing here clears `values` — so
              they can copy their unsaved changes out first. */}
          {errorCode === "conflict" && (
            <button type="button" onClick={() => window.location.reload()} className={`mt-2 ${dangerButtonClass}`}>
              Reload
            </button>
          )}
        </div>
      )}

      <FormSection id="venue-section-basics" title="Basics">
        {/* Name */}
        <div>
          <label htmlFor="venue-name" className={labelClass}>
            Name{requiredMark}
          </label>
          <input
            type="text"
            id="venue-name"
            name="name"
            value={values.name}
            onChange={(e) => setField("name", e.target.value)}
            onBlur={() => validateFieldOnBlur("name")}
            maxLength={FIELD_LIMITS.SUGGEST_VENUE_NAME}
            aria-required="true"
            aria-invalid={errors.name ? "true" : undefined}
            aria-describedby={errors.name ? "venue-name-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.name)}`}
          />
          {errors.name && <FieldError id="venue-name-error">{errors.name}</FieldError>}
        </div>

        {/* Category */}
        <div>
          <label htmlFor="venue-category" className={labelClass}>
            Category{requiredMark}
          </label>
          <select
            id="venue-category"
            name="category"
            value={values.category}
            onChange={(e) => setField("category", e.target.value as VenueCategory | "")}
            onBlur={() => validateFieldOnBlur("category")}
            aria-required="true"
            aria-invalid={errors.category ? "true" : undefined}
            aria-describedby={errors.category ? "venue-category-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.category)}`}
          >
            <option value="">Select a category</option>
            {(Object.keys(categoryLabels) as VenueCategory[]).map((key) => (
              <option key={key} value={key}>
                {categoryLabels[key]}
              </option>
            ))}
          </select>
          {errors.category && <FieldError id="venue-category-error">{errors.category}</FieldError>}
        </div>

        {/* Operator */}
        <div>
          <label htmlFor="venue-operator" className={labelClass}>
            Operator <span className={hintClass}>(optional)</span>
          </label>
          <input
            type="text"
            id="venue-operator"
            name="operator"
            value={values.operator}
            onChange={(e) => setField("operator", e.target.value)}
            maxLength={FIELD_LIMITS.SUGGEST_VENUE_NAME}
            className={inputClass}
          />
        </div>

        {/* Blessing box details — only when this venue IS a blessing box
            (Blessing Boxes slice 1). Every field optional, matching the build
            plan's admin story ("expose the box-only fields") with no stated
            required-ness. A fieldset so a screen reader hears the group's
            name; drawn as a heading and space, no box (#992). */}
        {values.category === "blessing_box" && (
          <fieldset className="space-y-5">
            <legend className={`${groupTitleClass} mb-3`}>Blessing box details</legend>

            <div>
              <label htmlFor="box-host-name" className={labelClass}>
                Host name <span className={hintClass}>(optional)</span>
              </label>
              <input
                type="text"
                id="box-host-name"
                name="host_name"
                value={values.hostName}
                onChange={(e) => setField("hostName", e.target.value)}
                aria-describedby="box-host-name-hint"
                maxLength={FIELD_LIMITS.SUGGEST_VENUE_NAME}
                className={inputClass}
              />
              <p id="box-host-name-hint" className={`mt-1 ${hintLineClass}`}>
                Like &ldquo;First Baptist Church&rdquo;.
              </p>
            </div>

            <div>
              <label htmlFor="box-host-note" className={labelClass}>
                Public note from the host <span className={hintClass}>(optional)</span>
              </label>
              <textarea
                id="box-host-note"
                name="host_note"
                rows={2}
                value={values.hostNote}
                onChange={(e) => setField("hostNote", e.target.value)}
                aria-describedby="box-host-note-hint"
                maxLength={FIELD_LIMITS.BOX_ADOPTER_NOTE}
                className={`${inputClass} resize-y min-h-[56px]`}
              />
              <p id="box-host-note-hint" className={`mt-1 ${hintLineClass}`}>
                Shown on the box&rsquo;s public page.
              </p>
            </div>

            <div>
              <label htmlFor="box-host-contact" className={labelClass}>
                Host contact <span className={hintClass}>(optional)</span>
              </label>
              <input
                type="text"
                id="box-host-contact"
                name="host_contact"
                value={values.hostContact}
                onChange={(e) => setField("hostContact", e.target.value)}
                aria-describedby="box-host-contact-hint"
                maxLength={FIELD_LIMITS.SUGGEST_CONTACT}
                className={inputClass}
              />
              <p id="box-host-contact-hint" className={`mt-1 ${hintLineClass}`}>
                Phone or email. Private, never shown publicly.
              </p>
            </div>

            <div>
              <label htmlFor="box-most-needed" className={labelClass}>
                Most needed <span className={hintClass}>(optional)</span>
              </label>
              <input
                type="text"
                id="box-most-needed"
                name="most_needed"
                value={values.mostNeeded}
                onChange={(e) => setField("mostNeeded", e.target.value)}
                aria-describedby="box-most-needed-hint"
                maxLength={FIELD_LIMITS.BOX_CHECKIN_NOTE}
                className={inputClass}
              />
              <p id="box-most-needed-hint" className={`mt-1 ${hintLineClass}`}>
                Like &ldquo;canned protein, diapers, no glass&rdquo;.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="box-installed-on" className={labelClass}>
                  Installed on <span className={hintClass}>(optional)</span>
                </label>
                <input
                  type="date"
                  id="box-installed-on"
                  name="installed_on"
                  value={values.installedOn}
                  onChange={(e) => setField("installedOn", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="box-removed-on" className={labelClass}>
                  Removed on <span className={hintClass}>(optional)</span>
                </label>
                <input
                  type="date"
                  id="box-removed-on"
                  name="removed_on"
                  value={values.removedOn}
                  onChange={(e) => setField("removedOn", e.target.value)}
                  className={inputClass}
                />
              </div>
            </div>
          </fieldset>
        )}
      </FormSection>

      {/* Location (#678): address, "Find location from address", lat/lng,
          then a static reference map under them, fed by the DEBOUNCED
          coordinates above (never raw values.lat/lng — see that state's own
          comment) so it redraws after typing or after "Find location from
          address" sets both fields at once.
          WHY stacked, not the map beside the fields (#926): the form is 672
          wide at most, so a 420 map beside them left the fields 202 wide and
          cut the address and coordinates off inside their boxes. */}
      <FormSection id="venue-section-location" title="Location">
        {/* Address: one box, not Street, City, State and ZIP (DESIGN.md, the
            Location block): the lookup takes and returns the whole line. */}
        <div>
          <label htmlFor="venue-address" className={labelClass}>
            Address{requiredMark}
          </label>
          <input
            type="text"
            id="venue-address"
            name="address"
            autoComplete="street-address"
            value={values.address}
            onChange={(e) => {
              setField("address", e.target.value);
              if (geocodeStatus === "no-address") {
                setGeocodeStatus("idle");
                setGeocodeMessage("");
              }
            }}
            onBlur={() => validateFieldOnBlur("address")}
            maxLength={FIELD_LIMITS.SUGGEST_ADDRESS}
            aria-required="true"
            aria-invalid={errors.address ? "true" : undefined}
            aria-describedby={errors.address ? "venue-address-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.address)}`}
          />
          {errors.address && <FieldError id="venue-address-error">{errors.address}</FieldError>}
        </div>

        {/* Find location from address (US Census geocoder — see
            src/lib/censusGeocode.ts for why Census, not Mapbox) */}
        <div>
          {/* Always pressable (#992 D2-19): with no address it says what to
              type instead of sitting greyed out with no reason given. While it
              looks up it keeps focus (busyButtonProps), so the keyboard is not lost. */}
          <button
            ref={findLocationRef}
            type="button"
            onClick={handleGeocode}
            {...busyButtonProps(geocodeStatus === "loading")}
            className={`${secondaryButtonClass} whitespace-nowrap`}
          >
            {/* WHY both words in one grid cell: the button keeps the width
                of the longer one while "Looking up…" shows, instead of
                shrinking and jumping back. The unseen one is aria-hidden. */}
            <span className="grid">
              <span
                aria-hidden={geocodeStatus === "loading" || undefined}
                className={`[grid-area:1/1] ${geocodeStatus === "loading" ? "invisible" : ""}`}
              >
                Find location from address
              </span>
              <span
                aria-hidden={geocodeStatus !== "loading" || undefined}
                className={`[grid-area:1/1] ${geocodeStatus === "loading" ? "" : "invisible"}`}
              >
                Looking up…
              </span>
            </span>
          </button>
          {/* "Looking up…" shows once, in the button; this line carries the
              result. It stays mounted while empty so the live region
              still announces the result when it lands, and min-h-4 keeps
              its room so the fields below don't jump when a line appears. */}
          <p id="geocode-message" aria-live="polite" className={`min-h-4 ${geocodeToneClass[geocodeStatus]}`}>
            {geocodeStatus !== "loading" && GEOCODE_PROBLEMS.has(geocodeStatus) && (
              <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
            )}
            <span>{geocodeStatus === "loading" ? "" : geocodeMessage}</span>
          </p>
          {geocodeCandidates.length > 0 && (
            <div className="mt-2">
              {/* Named by the line above ("Found 2 possible matches. Choose one below.") */}
              <ul aria-labelledby="geocode-message" className="space-y-1.5">
                {geocodeCandidates.map((match, i) => (
                  <li key={`${match.lat}-${match.lng}-${i}`}>
                    <button
                      type="button"
                      onClick={() => {
                        applyGeocodeMatch(match);
                        // The list goes away with the pressed match in it: focus goes back to Find location.
                        findLocationRef.current?.focus();
                      }}
                      className={pickerOptionClass}
                    >
                      {match.matchedAddress}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Latitude / Longitude */}
        {/* ponytail: number inputs, auto-fillable via "Find location from
            address" above but still hand-editable — the precise source of
            truth and the fallback when geocoding finds no match or is down.
            A map-click picker (drop a pin, read lat/lng from the click) is
            the next upgrade if geocoding ever proves too imprecise (e.g. a
            venue set back from its mailing address); no ceiling here beyond
            that remaining UX gap. */}
        {/* WHY these stay type="number" rather than the usual mobile-friendly
            type="text" + inputMode="decimal" swap: every longitude in Pueblo
            County is NEGATIVE (~-104.6), and inputMode="decimal" renders a
            keypad of digits and a decimal separator with no minus key, which
            would make longitude unenterable on a phone — the opposite of the
            intended fix. type="number" keeps a numeric keyboard that still
            offers a sign. The one genuine hazard of type="number" is that a
            wheel scroll over a FOCUSED field silently edits its value, and
            these two write straight to the public map's coordinates, so the
            onWheel handlers below blur the field instead. If this is ever
            revisited, verify the minus key on a real iPhone first. */}
        {/* Side by side at every width: at 360 each box is 139 wide, room
            for "-104.609123". */}
        <div className="grid grid-cols-2 gap-4">
          <div className="min-w-0">
            <label htmlFor="venue-lat" className={labelClass}>
              Latitude{requiredMark}
            </label>
            <input
              type="number"
              id="venue-lat"
              name="lat"
              step="any"
              value={values.lat}
              onChange={(e) => setField("lat", e.target.value)}
              onBlur={() => validateFieldOnBlur("lat")}
              onWheel={(e) => e.currentTarget.blur()}
              aria-required="true"
              aria-invalid={errors.lat ? "true" : undefined}
              aria-describedby={errors.lat ? "venue-lat-error" : undefined}
              className={`${inputBase} ${inputBorder(!!errors.lat)}`}
            />
            {errors.lat && <FieldError id="venue-lat-error">{errors.lat}</FieldError>}
          </div>
          <div className="min-w-0">
            <label htmlFor="venue-lng" className={labelClass}>
              Longitude{requiredMark}
            </label>
            <input
              type="number"
              id="venue-lng"
              name="lng"
              step="any"
              value={values.lng}
              onChange={(e) => setField("lng", e.target.value)}
              onBlur={() => validateFieldOnBlur("lng")}
              onWheel={(e) => e.currentTarget.blur()}
              aria-required="true"
              aria-invalid={errors.lng ? "true" : undefined}
              aria-describedby={errors.lng ? "venue-lng-error" : undefined}
              className={`${inputBase} ${inputBorder(!!errors.lng)}`}
            />
            {errors.lng && <FieldError id="venue-lng-error">{errors.lng}</FieldError>}
          </div>
        </div>

        <StaticLocationMap
          lat={debouncedCoords.lat}
          lng={debouncedCoords.lng}
          category={values.category}
          name={values.name}
          address={values.address}
        />

        <label className={checkboxRowClass}>
          <input
            type="checkbox"
            checked={values.outsideCounty}
            onChange={(e) => setField("outsideCounty", e.target.checked)}
            className={checkboxClass}
          />
          Outside Pueblo County
        </label>
      </FormSection>

      {values.category === "blessing_box" ? (
        <details className="group rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white px-4 py-1">
          <summary
            className={
              `-mx-2 flex min-h-12 touch-manipulation cursor-pointer list-none items-center justify-between gap-2 ` +
              `rounded-[var(--radius-sm)] px-2 text-sm font-medium text-[var(--color-ink-700)] ` +
              `transition-colors duration-150 hover:bg-[var(--color-sage-100)] ${PRESS_FEEDBACK} ${focusRingClass} ` +
              `[&::-webkit-details-marker]:hidden`
            }
          >
            <span>
              Hours and benefits <span className={hintClass}>(rarely needed for blessing boxes)</span>
            </span>
            <ChevronDown
              size={18}
              aria-hidden="true"
              className="shrink-0 text-[var(--color-ink-500)] transition-transform duration-150 group-open:rotate-180"
            />
          </summary>
          <div className="mt-1 space-y-6 border-t border-[var(--color-bone-200)] py-4">{hoursAndBenefits}</div>
        </details>
      ) : (
        hoursAndBenefits
      )}

      <FormSection id="venue-section-contact" title="Contact">
        {/* Phone */}
        <div>
          <label htmlFor="venue-phone" className={labelClass}>
            Phone <span className={hintClass}>(optional)</span>
          </label>
          <input
            type="tel"
            id="venue-phone"
            name="phone"
            autoComplete="tel"
            value={values.phone}
            onChange={(e) => setField("phone", e.target.value)}
            maxLength={FIELD_LIMITS.SUGGEST_CONTACT}
            className={inputClass}
          />
        </div>

        {/* Email */}
        <div>
          <label htmlFor="venue-email" className={labelClass}>
            Email <span className={hintClass}>(optional)</span>
          </label>
          <input
            type="email"
            id="venue-email"
            name="email"
            value={values.email}
            onChange={(e) => setField("email", e.target.value)}
            onBlur={() => validateFieldOnBlur("email")}
            autoComplete="email"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={FIELD_LIMITS.EMAIL}
            aria-invalid={errors.email ? "true" : undefined}
            aria-describedby={errors.email ? "venue-email-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.email)}`}
          />
          {errors.email && <FieldError id="venue-email-error">{errors.email}</FieldError>}
        </div>

        {/* Website */}
        <div>
          <label htmlFor="venue-url" className={labelClass}>
            Website <span className={hintClass}>(optional)</span>
          </label>
          <input
            type="url"
            id="venue-url"
            name="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            value={values.url}
            onChange={(e) => setField("url", e.target.value)}
            maxLength={FIELD_LIMITS.SUGGEST_CONTACT}
            className={inputClass}
          />
        </div>
      </FormSection>

      <FormSection id="venue-section-record" title="Record">
        {/* Source */}
        <div>
          <label htmlFor="venue-source" className={labelClass}>
            Source{requiredMark}
          </label>
          <input
            type="text"
            id="venue-source"
            name="source"
            value={values.source}
            onChange={(e) => setField("source", e.target.value)}
            onBlur={() => validateFieldOnBlur("source")}
            maxLength={FIELD_LIMITS.ADMIN_VENUE_SOURCE}
            aria-required="true"
            aria-invalid={errors.source ? "true" : undefined}
            aria-describedby={errors.source ? "venue-source-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.source)}`}
          />
          {errors.source && <FieldError id="venue-source-error">{errors.source}</FieldError>}
        </div>

        {/* Last verified */}
        <div>
          <label htmlFor="venue-last-verified" className={labelClass}>
            Last verified{requiredMark}
          </label>
          <input
            type="date"
            id="venue-last-verified"
            name="last_verified"
            value={values.lastVerified}
            onChange={(e) => setField("lastVerified", e.target.value)}
            onBlur={() => validateFieldOnBlur("last_verified")}
            aria-required="true"
            aria-invalid={errors.last_verified ? "true" : undefined}
            aria-describedby={errors.last_verified ? "venue-last-verified-error" : undefined}
            className={`${inputBase} ${inputBorder(!!errors.last_verified)}`}
          />
          {errors.last_verified && <FieldError id="venue-last-verified-error">{errors.last_verified}</FieldError>}
        </div>

        {/* Notes */}
        <div>
          <label htmlFor="venue-notes" className={labelClass}>
            Notes <span className={hintClass}>(optional)</span>
          </label>
          <textarea
            id="venue-notes"
            name="notes"
            rows={3}
            value={values.notes}
            onChange={(e) => setField("notes", e.target.value)}
            maxLength={FIELD_LIMITS.SUGGEST_NOTES}
            className={`${inputClass} resize-y min-h-[72px]`}
          />
        </div>

        {/* The place told us — edit mode only, not for blessing boxes */}
        {isEditMode && values.category !== "blessing_box" && (
          <div className="space-y-2">
            <label className={checkboxRowClass}>
              <input
                type="checkbox"
                checked={venueToldUs}
                onChange={(e) => setVenueToldUs(e.target.checked)}
                aria-describedby="venue-told-us-help"
                className={checkboxClass}
              />
              The place told us
            </label>
            <p id="venue-told-us-help" className={hintLineClass}>
              Tick this when the place itself gave you these details (feedback form, email, in person). The hours and
              contact details you change here are then locked: automatic data checks will only suggest changes to them,
              never make them. If you changed none, everything filled in is locked.
            </p>
            {venueToldUs && (
              <div>
                <label htmlFor="venue-told-us-note" className={labelClass}>
                  Who told us, and how <span className={hintClass}>(optional)</span>
                </label>
                <input
                  type="text"
                  id="venue-told-us-note"
                  value={venueToldUsNote}
                  maxLength={FIELD_LIMITS.VENUE_TOLD_US_NOTE}
                  onChange={(e) => setVenueToldUsNote(e.target.value)}
                  placeholder="e.g. Heather, admin assistant, by email"
                  className={inputClass}
                />
              </div>
            )}
          </div>
        )}
      </FormSection>
      </fieldset>

      {/* Cancel, then submit (#926 decision 6). Cancel is a link, so the
          submit stays the form's first submit button and Enter still saves.
          It goes where a save would land, and is off while a save runs. */}
      {!readOnly && (
      <div className={saveBarClass(isDirty)}>
        {/* Asked here because, while the form has changes, this bar is on screen wherever the link was. */}
        {/* While it asks, the row's Cancel (itself a way to leave) is hidden so Keep editing is the one
            safe button; invisible, not removed, so Save does not move. */}
        {guard.leaving && (
          <div className="mb-3">
            <AdminConfirm
              title="Leave without saving?"
              cancelLabel="Keep editing"
              confirmLabel="Leave"
              tone="danger"
              onConfirm={guard.leave}
              onCancel={guard.keepEditing}
            >
              The changes on this page are not saved.
            </AdminConfirm>
          </div>
        )}
        <div className={saveRowClass}>
          <Link href={afterSaveHref} className={`${ADMIN_SECONDARY_BUTTON} ${guard.leaving ? "invisible" : ""}`} {...cancelLinkProps(status === "submitting")}>
            Cancel
          </Link>
          <button type="submit" {...busyButtonProps(status === "submitting")} className={ADMIN_PRIMARY_BUTTON}>
            {status === "submitting" ? "Saving…" : isEditMode ? "Save changes" : "Add place"}
          </button>
        </div>
      </div>
      )}
    </form>
  );
}

/** One of the form's six sections (#992 D2-10): a one-word heading over its fields, no box. */
function FormSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-5">
      <h3 id={id} className={sectionTitleClass}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A field's red line with the alert icon the public forms use (#992 D2-19). */
function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className={errorClass}>
      <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
