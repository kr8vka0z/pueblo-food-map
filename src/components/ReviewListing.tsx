/**
 * ReviewListing — the review deck card's body (#1004, option C): the place as
 * the map lists it (name, category, address, hours, phone, website, SNAP and
 * WIC, last checked; only the lines it has), with what the item changes
 * marked in place: the old value struck through in ink 500, the new one under
 * it in ink 900 semibold, on a sage 50 block. No coloured edge stripe
 * (DESIGN.md Don'ts). Hours mark only the days that change.
 *
 * A removal, a new place and a restore are said in one line of words above
 * the listing (no banner box); a visitor's report shows their words above it;
 * a check-only item marks the checked date and says nothing else changes.
 * The first marked line carries data-mark, so ReviewQueue can bring it into
 * view when a tall card arrives.
 */

import { Fragment, type ReactNode } from "react";
import CategoryLabel from "@/components/CategoryLabel";
import { formatFieldValue } from "@/components/ProposalCard";
import type { ReviewGroup } from "@/components/ReviewQueue";
import { cardNameClass, fieldLabelClass, keepTogetherClass } from "@/lib/adminCardStyles";
import { formatLastVerified } from "@/lib/adminVenues";
import { renameMetaOf, reviewableDiffFields } from "@/lib/adminProposals";
import { categoryLabels } from "@/lib/categories";
import { fieldLabel } from "@/lib/fieldLabels";
import type { ReviewItem } from "@/lib/publicSubmissions";
import type { VenueCategory } from "@/types/venue";

interface ReviewListingProps {
  item: ReviewItem;
  group: ReviewGroup;
  /** The item's one-line summary (modelOf), said where the listing alone would not say what the item is. */
  summary: string;
  /** What approving also links ("Care and Share listing"), from linkedListingOf, or null. */
  linkedListing: string | null;
}

type Values = Record<string, unknown>;
type Changes = Record<string, { before: unknown; after: unknown }>;

/** How the card reads one item: where the listing comes from and what is marked on it. */
interface Reading {
  values: Values;
  changes: Changes;
  whole?: { off: boolean; text: string };
  notes: string[];
  words?: string;
  checked?: { before: unknown; after: unknown };
  deadLink?: { url: unknown; status: number | null };
  /** A new place from the public: its hours and contact are free text. */
  hoursText?: string;
  contact?: string;
}

const LISTED = ["name", "category", "address", "hours_weekly", "hours_irregular", "phone", "url", "accepts_snap", "accepts_wic"];
const DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MARK = "-mx-2 rounded-[var(--radius-sm)] bg-[var(--color-sage-50)] px-2 py-1.5";

function venueValues(group: ReviewGroup): Values {
  const v = group.venue;
  if (!v) return { name: group.name, address: group.address };
  return {
    name: v.name,
    category: v.category,
    address: v.address,
    hours_weekly: v.hours_weekly,
    hours_irregular: v.hours_irregular,
    phone: v.phone,
    url: v.url,
    accepts_snap: v.accepts_snap,
    accepts_wic: v.accepts_wic,
    last_verified: v.last_verified,
  };
}

function readItem(item: ReviewItem, group: ReviewGroup, summary: string, linkedListing: string | null): Reading {
  const values = venueValues(group);
  const plain: Reading = { values, changes: {}, notes: [summary] };
  if (item.kind === "submission") {
    const s = item.submission;
    if (s.parseError) return plain;
    if (s.kind === "new_venue") {
      const p = s.payload;
      return {
        values: { name: p.venueName, category: p.category, address: p.address, accepts_snap: p.acceptsSnap ? 1 : null, accepts_wic: p.acceptsWic ? 1 : null },
        changes: {},
        whole: { off: false, text: "New place, suggested by a visitor" },
        notes: [],
        hoursText: p.hours || undefined,
        contact: p.contact || undefined,
      };
    }
    return { values, changes: {}, notes: [summary], words: s.payload.description };
  }

  const p = item.proposal;
  if (p.parseError) return plain;
  const { row, diff } = p;
  const before = (diff.before ?? {}) as Values;
  const after = (diff.after ?? {}) as Values;
  const linked = linkedListing && !renameMetaOf(diff) ? [`Approving also links the ${linkedListing}.`] : [];
  if (row.source === "link_health") {
    const status = typeof diff.meta?.http_status === "number" ? diff.meta.http_status : null;
    return { values, changes: {}, notes: [], deadLink: { url: before.url ?? values.url, status } };
  }
  if (row.change_type === "remove") {
    const why = typeof diff.meta?.summary === "string" ? [diff.meta.summary] : [];
    return { values, changes: {}, whole: { off: true, text: "Comes off the map" }, notes: why };
  }
  if (row.change_type === "add") {
    // Same test as modelOf's Restore: an add aimed at an archived row.
    if (group.venue?.status === "archived") return { values, changes: {}, whole: { off: false, text: "Goes back on the map" }, notes: [] };
    return { values: { ...after, last_verified: null }, changes: {}, whole: { off: false, text: "New place, added as a draft" }, notes: [] };
  }
  const fields = reviewableDiffFields(diff);
  if (fields.length > 0) {
    const changes: Changes = {};
    for (const f of fields) changes[f] = { before: before[f], after: after[f] };
    return { values, changes, notes: linked };
  }
  // Nothing but the checked date (or not even that: then Reject is the only answer).
  if (!diff.fields_changed.includes("last_verified")) return plain;
  return {
    values,
    changes: {},
    notes: [summary, "Nothing changes but the checked date.", ...linked],
    checked: { before: before.last_verified ?? values.last_verified, after: after.last_verified },
  };
}

/** A value as the card shows it: formatFieldValue, with an empty value as words. */
function shown(field: string, value: unknown): string {
  if (field === "category") return categoryLabels[value as VenueCategory] ?? String(value ?? "Not listed");
  const text = formatFieldValue(field, value);
  return text === "(empty)" ? "Not listed" : text;
}

function has(field: string, value: unknown): boolean {
  if (field === "accepts_snap" || field === "accepts_wic") return value === 0 || value === 1 || value === true || value === false;
  return value !== null && value !== undefined && value !== "" && shown(field, value) !== "Not listed";
}

/** "Mon: 9am – 5pm, 6pm – 8pm · Tue: …" (formatFieldValue's hours) as day → slots. */
function dayMap(text: string): Map<string, string> {
  const map = new Map<string, string>();
  if (text === "(empty)") return map;
  for (const piece of text.split(" · ")) {
    const at = piece.indexOf(": ");
    if (at > 0) map.set(piece.slice(0, at), piece.slice(at + 2));
  }
  return map;
}

const dayRank = (day: string) => {
  const i = DAY_ORDER.indexOf(day.slice(0, 3));
  return i < 0 ? DAY_ORDER.length : i;
};

// Each time range stays on one line; a day's line breaks only between ranges.
function Slots({ text }: { text: string }) {
  return text.split(", ").map((slot, i) => (
    <Fragment key={i}>
      {i > 0 && ", "}
      <span className="whitespace-nowrap">{slot}</span>
    </Fragment>
  ));
}

/**
 * A value as words; a web address may break after a "/" or a "." (never
 * inside "https://"), and anywhere only as a last resort (valueClass).
 * WHY a loop, not a lookbehind regex: a lookbehind is a syntax error on iPhone
 * Safari before 16.4, which would stop the whole admin script.
 */
function Words({ field, value }: { field: string; value: unknown }) {
  const text = shown(field, value);
  if (field !== "url") return text;
  const parts: string[] = [];
  let from = 0;
  for (let i = 1; i < text.length; i++) {
    if ((text[i] === "/" || text[i] === ".") && text[i - 1] !== "/" && text[i - 1] !== ":") {
      parts.push(text.slice(from, i + 1));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** Old struck through over new. The strike is not heard, so a screen reader gets "was … changes to …". */
function OldNew({ old, next, oldClass = "" }: { old: ReactNode; next: ReactNode; oldClass?: string }) {
  return (
    <>
      <span className={`block text-[var(--color-ink-500)] line-through decoration-1 ${oldClass}`}>
        <span className="sr-only">was </span>
        {old}
      </span>
      <span className="block font-semibold text-[var(--color-ink-900)]">
        <span className="sr-only">changes to </span>
        {next}
      </span>
    </>
  );
}

function valueClass(field: string): string {
  if (field === "url") return "[overflow-wrap:anywhere]";
  if (field === "phone") return keepTogetherClass;
  return "text-balance";
}

/** A line of the listing: label beside the value, or label above old and new when the item changes it. */
function Line({ label, field, children, marked }: { label: string; field: string; children: ReactNode; marked: boolean }) {
  if (marked) {
    // data-mark="checked": the deck never scrolls to a check-only date (ReviewQueue's arrival jump).
    return (
      <div data-mark={field === "last_verified" ? "checked" : ""} className={`mt-2 ${MARK}`}>
        <span className={`${fieldLabelClass} block`}>{label}</span>
        <div className={valueClass(field)}>{children}</div>
      </div>
    );
  }
  return (
    <div className="mt-2 grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-x-2 max-[299px]:grid-cols-1">
      <span className={fieldLabelClass}>{label}</span>
      <span className={`text-[var(--color-ink-700)] ${valueClass(field)}`}>{children}</span>
    </div>
  );
}

function FieldLine({ field, label, r }: { field: string; label?: string; r: Reading }) {
  const c = r.changes[field];
  const name = label ?? fieldLabel(field);
  if (c) {
    return (
      <Line label={name} field={field} marked>
        <OldNew old={<Words field={field} value={c.before} />} next={<Words field={field} value={c.after} />} />
      </Line>
    );
  }
  const v = r.values[field];
  if (!has(field, v)) return null;
  return (
    <Line label={name} field={field} marked={false}>
      <Words field={field} value={v} />
    </Line>
  );
}

function Hours({ r }: { r: Reading }) {
  const c = r.changes.hours_weekly;
  let rows: { day: string; times: string; old?: string }[];
  if (c) {
    const o = dayMap(formatFieldValue("hours_weekly", c.before));
    const n = dayMap(formatFieldValue("hours_weekly", c.after));
    rows = [...new Set([...o.keys(), ...n.keys()])]
      .sort((a, b) => dayRank(a) - dayRank(b))
      .map((day) => {
        const was = o.get(day) ?? "Not listed";
        const now = n.get(day) ?? "Not listed";
        return was === now ? { day, times: now } : { day, times: now, old: was };
      });
  } else {
    rows = has("hours_weekly", r.values.hours_weekly)
      ? [...dayMap(formatFieldValue("hours_weekly", r.values.hours_weekly))].map(([day, times]) => ({ day, times }))
      : [];
  }
  const monthly = has("hours_irregular", r.values.hours_irregular) || r.changes.hours_irregular;
  if (rows.length === 0) {
    if (monthly) return null;
    return (
      <div className="mt-2">
        <span className={`${fieldLabelClass} block`}>Hours</span>
        <span className="text-[var(--color-ink-500)]">{r.hoursText ?? "Hours unknown, call ahead"}</span>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <span className={`${fieldLabelClass} block`}>Hours</span>
      <dl>
        {rows.map((row) => (
          // One fixed day column wide enough for "Mon – Sat"; times never break inside a range.
          <div key={row.day} data-mark={row.old ? "" : undefined} className={`grid grid-cols-[80px_minmax(0,1fr)] gap-x-3 max-[299px]:grid-cols-1 ${row.old ? `my-0.5 ${MARK}` : ""}`}>
            <dt>{row.day}</dt>
            <dd>{row.old ? <OldNew old={<Slots text={row.old} />} next={<Slots text={row.times} />} /> : <Slots text={row.times} />}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Website({ r }: { r: Reading }) {
  if (!r.deadLink) return <FieldLine field="url" r={r} />;
  const { url, status } = r.deadLink;
  const says = status === 404 ? "Answers “page not found”" : status ? `Answers with error ${status}` : "Did not answer on the last check";
  return (
    <Line label="Website" field="url" marked>
      <span className="block text-[var(--color-ink-700)]">
        <Words field="url" value={url} />
      </span>
      <span className="block font-semibold text-[var(--color-ink-900)]">{says}</span>
    </Line>
  );
}

export default function ReviewListing({ item, group, summary, linkedListing }: ReviewListingProps) {
  const r = readItem(item, group, summary, linkedListing);
  const name = r.changes.name;
  const category = r.values.category as string | undefined;
  const extra = Object.keys(r.changes).filter((f) => !LISTED.includes(f));
  return (
    <div data-listing className="text-sm text-[var(--color-ink-700)]">
      {r.notes.map((n) => (
        <p key={n} className="mb-3 text-pretty text-[var(--color-ink-700)]">
          {n}
        </p>
      ))}
      {r.words !== undefined && (
        <>
          <p className={`${fieldLabelClass} mb-1`}>A visitor wrote</p>
          <blockquote className="mb-3 whitespace-pre-line text-pretty rounded-[var(--radius-sm)] bg-[var(--color-bone-50)] px-3 py-2 text-[var(--color-ink-900)]">
            “{r.words}”
          </blockquote>
        </>
      )}
      {r.whole && (
        <p className={`mb-2 font-semibold ${r.whole.off ? "text-[var(--color-danger)]" : "text-[var(--color-sage-700)]"}`}>{r.whole.text}</p>
      )}
      {/* A place coming off the map reads quieter, every word ink 500 (the category's own colour too). */}
      <div className={r.whole?.off ? "[&_*]:text-[var(--color-ink-500)]!" : undefined}>
        {name ? (
          <h3 data-mark className={`${cardNameClass} ${MARK}`}>
            <OldNew old={shown("name", name.before)} next={shown("name", name.after)} oldClass="font-normal" />
          </h3>
        ) : (
          <h3 className={cardNameClass}>{String(r.values.name ?? group.name)}</h3>
        )}
        {r.changes.category ? (
          <FieldLine field="category" r={r} />
        ) : category && category in categoryLabels ? (
          <CategoryLabel category={category as VenueCategory} label={categoryLabels[category as VenueCategory]} />
        ) : null}
        <FieldLine field="address" r={r} />
        <Hours r={r} />
        <FieldLine field="hours_irregular" r={r} />
        <FieldLine field="phone" r={r} />
        {r.contact && (
          <Line label="Contact" field="phone" marked={false}>
            {r.contact}
          </Line>
        )}
        <Website r={r} />
        <FieldLine field="accepts_snap" r={r} />
        <FieldLine field="accepts_wic" r={r} />
        {extra.map((f) => (
          <FieldLine key={f} field={f} r={r} />
        ))}
        {r.checked ? (
          <Line label="Last checked" field="last_verified" marked>
            <OldNew old={checkedText(r.checked.before)} next={checkedText(r.checked.after)} />
          </Line>
        ) : (
          has("last_verified", r.values.last_verified) && (
            <p className="mt-3 text-xs text-[var(--color-ink-500)]">Last checked {checkedText(r.values.last_verified)}</p>
          )
        )}
      </div>
    </div>
  );
}

function checkedText(value: unknown): string {
  return typeof value === "string" && value ? formatLastVerified(value) : "Not yet";
}
