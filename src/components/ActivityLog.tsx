/**
 * ActivityLog — the owner-only admin Activity page's body (#679): filters,
 * then days → sign-ins → actions. Pure presentation over
 * src/lib/activityLog.ts's buildActivityDays(); the page
 * (src/app/(site)/admin/activity/page.tsx) does the owner check and the loading.
 *
 * Plain server component: the filters are a GET form and long runs collapse
 * with a native <details>, so nothing here needs client JS.
 */

import Link from "next/link";
import {
  cardClass,
  controlLabelClass,
  emptyStateClass,
  focusRingClass,
  formatSubmittedAt,
  keepTogetherClass,
  linkClass,
  secondaryButtonClass,
  sectionTitleClass,
  tagClass,
  type TagTone,
} from "@/lib/adminCardStyles";
import { ADMIN_PRIMARY_BUTTON, inputClass } from "@/components/formClasses";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import {
  ACTIVITY_TYPES,
  describeDevice,
  describeFailure,
  describeLocation,
  formatTime,
  localYmd,
  maskIp,
  METHOD_LABELS,
  summarizeAction,
  type ActivityDay,
  type ActivityFilters,
  type ActivityGroup,
  type ActivityItem,
  type AuthEventRow,
} from "@/lib/activityLog";
import { fieldLabel } from "@/lib/fieldLabels";
import { TIME_ZONE } from "@/lib/eventTime";

// A stored date ("2026-07-18") is a calendar day, so it is read in UTC to stay that day.
const DAY_FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const SHORT_DAY_FORMAT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: TIME_ZONE });

/** A changed value as the rest of the admin shows dates (#992): "Jul 18, 2026", a timestamp in Pueblo time; anything else as stored. */
function showValue(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return DAY_FORMAT.format(new Date(Date.UTC(y, m - 1, d, 12)));
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return formatSubmittedAt(value);
  return value;
}

/** Readable names for system actors (actor_email without an "@"). */
const AUTOMATIC_ACTOR_LABELS: Record<string, string> = {
  "refresh-pipeline": "weekly data refresh",
  "refresh-pipeline-ai": "data refresh, AI auto-apply",
  "events-api": "events added by the CLI",
};

/** Runs of this many or more consecutive same-tag actions collapse. */
const COLLAPSE_RUN = 3;

// activityLog.ts's three tones mapped onto the shared tag tones (#926 decision 12).
const TAG_TONE: Record<"neutral" | "good" | "bad", TagTone> = { neutral: "neutral", good: "calm", bad: "attention" };

function Tag({ tone, children }: { tone: keyof typeof TAG_TONE; children: React.ReactNode }) {
  return <span className={`${tagClass(TAG_TONE[tone])} shrink-0`}>{children}</span>;
}

function Ip({ ip }: { ip: string | null }) {
  if (!ip) return null;
  const masked = maskIp(ip);
  if (masked === ip) return <span className="tabular-nums">{ip}</span>;
  return (
    <details className="inline">
      <summary
        title={ip}
        // The ::before stretches the tap area to 48 tall around the 20 px line (#992) without making the line taller.
        className={`relative inline cursor-pointer list-none rounded-[var(--radius-sm)] tabular-nums underline decoration-dotted underline-offset-[0.2em] before:absolute before:-inset-y-[14px] before:inset-x-0 before:content-[''] ${focusRingClass} [&::-webkit-details-marker]:hidden`}
      >
        {masked}
      </summary>{" "}
      <span className="tabular-nums text-[var(--color-ink-700)]">({ip})</span>
    </details>
  );
}

function DeviceLine({ row }: { row: AuthEventRow }) {
  const parts = [describeDevice(row.user_agent), describeLocation(row)].filter(Boolean);
  // A no-break space ties each dot to the part before it, so a line ends on
  // the dot and never starts with one (#992: at 360 "· 203.0.113.x" began a line).
  return (
    <div className="mt-0.5 text-sm text-[var(--color-ink-500)]">
      {parts.join("\u00a0· ")}
      {row.ip && (
        <>
          {"\u00a0· "}
          <Ip ip={row.ip} />
        </>
      )}
    </div>
  );
}

function ActionLine({ item, dayYmd }: { item: ActivityItem; dayYmd: string }) {
  // A sign-in's later actions sit under the sign-in's day; one after midnight says its own date (#992).
  const otherDay = localYmd(item.at) !== dayYmd;
  const time = (
    <span className={`${otherDay ? "" : "w-16"} shrink-0 whitespace-nowrap text-sm tabular-nums text-[var(--color-ink-500)]`}>
      {otherDay && `${SHORT_DAY_FORMAT.format(new Date(item.at))}, `}
      {formatTime(item.at)}
    </span>
  );
  if (item.kind === "auth") {
    const label =
      item.row.event === "sign_out" ? "Signed out" : item.row.event === "passkey_added" ? "Added a passkey" : "Removed a passkey";
    return (
      <li className="flex items-start gap-3 py-2">
        {time}
        <Tag tone="neutral">{label}</Tag>
      </li>
    );
  }
  const { row } = item;
  const summary = summarizeAction(row);
  return (
    <li className="flex items-start gap-3 py-2">
      {time}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={summary.tone}>{summary.tag}</Tag>
          {row.venue_id && row.venue_name ? (
            <Link
              href={`/admin/venues/${encodeURIComponent(row.venue_id)}/edit`}
              className={`${linkClass} text-sm`}
            >
              {row.venue_name}
            </Link>
          ) : row.entity === "event" && row.venue_name ? (
            // An event row carries the event's name in venue_name (activityLog.ts); link it like a place.
            <Link href={`/admin/events/${encodeURIComponent(row.entity_id)}/edit`} className={`${linkClass} text-sm`}>
              {row.venue_name}
            </Link>
          ) : row.venue_name ? (
            <span className="text-sm font-medium text-[var(--color-ink-700)]">{row.venue_name}</span>
          ) : null}
          {summary.note && <span className="text-sm text-[var(--color-ink-500)]">{summary.note}</span>}
          {summary.prUrl && (
            <a href={summary.prUrl} className={`${linkClass} text-sm`} rel="noreferrer" target="_blank">
              GitHub PR
            </a>
          )}
        </div>
        {summary.changes.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-sm text-[var(--color-ink-700)]">
            {summary.changes.map((c) => {
              // The phone value is kept whole when it fits, but may wrap: it is
              // free text and can hold several numbers (#926).
              // A date reads as one unit ("Jul 18, 2026"), so it never breaks before its year.
              // Same test as showValue: only a value that IS a date, not a note that starts with one.
              const keep = (v: string) => (/^\d{4}-\d{2}-\d{2}($|T\d{2}:\d{2})/.test(v) ? "whitespace-nowrap" : c.field === "phone" ? keepTogetherClass : "");
              return (
                <li key={c.field} className="break-words">
                  <span className="font-medium">{fieldLabel(c.field)}</span>:{" "}
                  <span className={`text-[var(--color-ink-500)] ${keep(c.before)}`}>{showValue(c.before)}</span> →{" "}
                  <span className={keep(c.after)}>{showValue(c.after)}</span>
                </li>
              );
            })}
            {summary.moreChanges > 0 && <li className="text-[var(--color-ink-500)]">+{summary.moreChanges} more {summary.moreChanges === 1 ? "field" : "fields"}</li>}
          </ul>
        )}
      </div>
    </li>
  );
}

function itemTag(item: ActivityItem): string {
  return item.kind === "action" ? summarizeAction(item.row).tag : item.row.event;
}

/** Splits items into runs; runs of COLLAPSE_RUN+ same-tag actions collapse behind "Edited 4 · show all". */
function ItemList({ items, dayYmd }: { items: ActivityItem[]; dayYmd: string }) {
  const runs: ActivityItem[][] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (last && itemTag(last[0]) === itemTag(item)) last.push(item);
    else runs.push([item]);
  }
  return (
    <ul className="mt-2 divide-y divide-[var(--color-bone-200)] border-t border-[var(--color-bone-200)]">
      {runs.map((run) =>
        run.length >= COLLAPSE_RUN && run[0].kind === "action" ? (
          <li key={`${run[0].at}-${run.length}`} className="py-2">
            <details>
              <summary
                // The shared sage 100 tint under the pointer (#926 decision 1); -mx-2 px-2
                // gives the tint room around the words without moving them.
                className={`-mx-2 min-h-12 touch-manipulation cursor-pointer rounded-[var(--radius-sm)] px-2 py-2 text-sm font-medium text-[var(--color-ink-700)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] ${PRESS_FEEDBACK} ${focusRingClass}`}
              >
                {itemTag(run[0])} {run.length} · show all
              </summary>
              <ul className="divide-y divide-[var(--color-bone-200)]">
                {run.map((item) => (
                  <ActionLine key={`${item.kind}-${item.row.id}`} item={item} dayYmd={dayYmd} />
                ))}
              </ul>
            </details>
          </li>
        ) : (
          run.map((item) => <ActionLine key={`${item.kind}-${item.row.id}`} item={item} dayYmd={dayYmd} />)
        ),
      )}
    </ul>
  );
}

function GroupCard({ group, dayYmd }: { group: ActivityGroup; dayYmd: string }) {
  if (group.kind === "failed") {
    const { row } = group;
    return (
      <li className={`${cardClass} border-[var(--color-danger)]`}>
        <p className="text-sm font-semibold text-[var(--color-danger)]">
          {formatTime(row.created_at)} · Failed sign-in{row.email ? `: ${row.email}` : ""}
        </p>
        <p className="mt-0.5 text-sm text-[var(--color-danger)]">{describeFailure(row)}</p>
        <DeviceLine row={row} />
      </li>
    );
  }
  if (group.kind === "event") {
    return (
      <li className={cardClass}>
        {/* ActionLine is an <li>: a bare <li> in an <li> is split apart by the browser's HTML parser, putting the row outside this card until hydration. */}
        <ul>
          <ActionLine item={{ kind: "auth", at: group.at, row: group.row }} dayYmd={dayYmd} />
        </ul>
      </li>
    );
  }
  let heading: React.ReactNode;
  let sub: React.ReactNode = null;
  if (group.kind === "session") {
    const signIn = group.signIn;
    heading = signIn ? (
      <>
        {formatTime(signIn.created_at)} · {signIn.email ?? group.email ?? "Unknown account"} signed in
        {signIn.method && METHOD_LABELS[signIn.method] ? ` with ${METHOD_LABELS[signIn.method]}` : ""}
      </>
    ) : (
      <>{group.email ?? "Unknown account"} signed in before sign-ins were recorded</>
    );
    sub = signIn ? <DeviceLine row={signIn} /> : null;
  } else if (group.kind === "automatic") {
    heading = <>Automatic: {AUTOMATIC_ACTOR_LABELS[group.actor] ?? group.actor}</>;
  } else {
    heading = <>{group.email}, before sign-ins were recorded</>;
  }
  return (
    <li className={cardClass}>
      <p className="text-sm font-semibold text-[var(--color-ink-900)]">{heading}</p>
      {sub}
      {group.items.length > 0 && <ItemList items={group.items} dayYmd={dayYmd} />}
    </li>
  );
}

export interface ActivityLogProps {
  days: ActivityDay[];
  filters: ActivityFilters;
  people: string[];
  /** href for the next "Show older" page, or null. */
  olderHref: string | null;
  /** True when the address carried any filter: an empty result then says no activity matches, else "No activity yet." */
  filtered?: boolean;
}

export default function ActivityLog({ days, filters, people, olderHref, filtered = false }: ActivityLogProps) {
  return (
    // Its parts sit 24 apart, the same gap as the page body's (#926).
    <div className="flex flex-col gap-5">
      {/* #992 layout: on a phone From and To side by side, the rest full width;
          from 640 two columns; from 1024 one row of controls at their own
          widths (dates 160), the name box taking what is left, the buttons
          last, wrapping only where the row runs out. */}
      <form method="get" action="/admin/activity" className={`${cardClass} grid grid-cols-2 gap-4 lg:flex lg:flex-wrap lg:items-end`}>
        <div className="col-span-2 sm:col-span-1 lg:w-[180px]">
          <label htmlFor="activity-person" className={controlLabelClass}>
            Person
          </label>
          <select id="activity-person" name="person" defaultValue={filters.person} className={inputClass}>
            <option value="">Everyone</option>
            <option value="automatic">Automatic</option>
            {people.map((email) => (
              <option key={email} value={email}>
                {email}
              </option>
            ))}
          </select>
        </div>
        <div className="col-span-2 sm:col-span-1 lg:w-[180px]">
          <label htmlFor="activity-type" className={controlLabelClass}>
            Activity
          </label>
          <select id="activity-type" name="type" defaultValue={filters.type} className={inputClass}>
            {ACTIVITY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
        {/* min-w-0: a date box has a wide built-in minimum that would push two of them past a 360 phone. */}
        <div className="min-w-0 lg:w-[160px]">
          <label htmlFor="activity-from" className={controlLabelClass}>
            From
          </label>
          <input id="activity-from" type="date" name="from" defaultValue={filters.from} className={`${inputClass} min-w-0`} />
        </div>
        <div className="min-w-0 lg:w-[160px]">
          <label htmlFor="activity-to" className={controlLabelClass}>
            To
          </label>
          <input id="activity-to" type="date" name="to" defaultValue={filters.to} className={`${inputClass} min-w-0`} />
        </div>
        <div className="col-span-2 lg:min-w-[200px] lg:flex-1">
          <label htmlFor="activity-q" className={controlLabelClass}>
            Place or box name
          </label>
          <input
            id="activity-q"
            type="search"
            name="q"
            defaultValue={filters.q}
            placeholder="e.g. Soup Kitchen"
            className={inputClass}
          />
        </div>
        <div className="col-span-2 flex gap-3 lg:flex-none">
          {/* Fills the row beside Clear filters on a phone; its own width from 640 (#926). */}
          <button type="submit" className={`${ADMIN_PRIMARY_BUTTON} flex-1 sm:flex-none`}>
            Show activity
          </button>
          {/* The page's one Clear filters, always here, so an empty result needs no second one (#926). */}
          <Link href="/admin/activity" className={secondaryButtonClass}>
            Clear filters
          </Link>
        </div>
      </form>

      {days.length === 0 ? (
        // No second Clear filters here: the form above always has one (#926).
        <div className={emptyStateClass}>
          <p>{filtered ? "No activity matches these filters." : "No activity yet."}</p>
        </div>
      ) : (
        days.map((day) => (
          <section key={day.ymd} aria-labelledby={`day-${day.ymd}`}>
            {/* h3: the page title is the h2 (#926 decision 5). */}
            <h3 id={`day-${day.ymd}`} className={`${sectionTitleClass} mb-3`}>
              {day.label}
            </h3>
            <ul className="space-y-3">
              {day.groups.map((group) => (
                <GroupCard key={group.key} group={group} dayYmd={day.ymd} />
              ))}
            </ul>
          </section>
        ))
      )}

      {olderHref && (
        <Link href={olderHref} className={`${secondaryButtonClass} self-start`}>
          Show older
        </Link>
      )}
    </div>
  );
}
