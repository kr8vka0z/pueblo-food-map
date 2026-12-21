"use client";

/**
 * EventSubmissionsList — "Sent in by the public" on the admin Events tab
 * (#883): pending "Share an event" submissions, newest first, each with its
 * details, flyer, and the sender's name and email (admin-only, never public).
 *
 * Each item's two actions sit in one three-dot menu at its top right (#926
 * decision 9): "Make it a draft event" calls the convert route and opens the
 * new draft in the event form; when the address couldn't be located the
 * route answers `needs_location` and this opens the prefilled "Add event"
 * form instead. "Dismiss" (last, in red) hides the submission (a status
 * change; nothing is deleted). An unreadable submission has only Dismiss,
 * so it gets a plain button, not a menu. Either Dismiss asks first in the
 * on-page confirm (#992): nothing on the page brings a dismissed one back.
 */

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatEventWhen, sameDenverDay, TIME_ZONE } from "@/lib/eventTime";
import type { PendingEventSubmission } from "@/lib/eventSubmissions";
import { safeUrl } from "@/lib/safeUrl";
import {
  cardClass,
  cardNameClass,
  failureLineClass,
  fieldLabelClass,
  keepTogetherClass,
  secondaryButtonClass,
  sectionTitleClass,
  tapLinkClass,
} from "@/lib/adminCardStyles";
import AdminRowMenu from "@/components/AdminRowMenu";
import AdminConfirm, { useAdminConfirm } from "@/components/AdminConfirm";

// Pueblo time, as formatEventWhen, so the server and the browser agree on hydration.
const dayFormatter = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short", month: "short", day: "numeric", year: "numeric" });
const timeFormatter = new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit" });

/** A same-day event prints its date once ("Mon, Dec 28, 2026 · 10:00 AM to 12:00 PM"), keeping the time range on one line. */
function EventWhen({ startsAt, endsAt }: { startsAt: string; endsAt: string }) {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (!sameDenverDay(start, end)) {
    return (
      <>
        <span className="font-medium text-[var(--color-ink-900)]">{formatEventWhen(startsAt)}</span> to {formatEventWhen(endsAt)}
      </>
    );
  }
  return (
    <>
      <span className={`${keepTogetherClass} font-medium text-[var(--color-ink-900)]`}>{dayFormatter.format(start)} ·</span>{" "}
      <span className="whitespace-nowrap">
        {timeFormatter.format(start)} to {timeFormatter.format(end)}
      </span>
    </>
  );
}

const FAILED: Record<"convert" | "dismiss", string> = {
  convert: "The draft event was not made. Try again.",
  dismiss: "The submission was not dismissed. Try again.",
};

function SubmissionCard({ item, onDismissed }: { item: PendingEventSubmission; onDismissed: (card: HTMLLIElement, name: string) => void }) {
  const router = useRouter();
  const nameId = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Dismiss asks first. From the menu, closing the confirm hands focus back
  // to the three-dot button (the menu item is gone by then); the plain
  // button is the hook's own trigger.
  const { asking, ask, cancel, triggerRef } = useAdminConfirm();
  const headerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLLIElement>(null);
  const p = item.payload;
  const name = p?.name || "this event";
  const link = p ? safeUrl(p.linkUrl) : null;

  function cancelDismiss() {
    cancel();
    headerRef.current?.querySelector("button")?.focus();
  }

  async function act(path: "convert" | "dismiss") {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/event-submissions/${encodeURIComponent(item.id)}/${path}`, { method: "POST" });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; editUrl?: string; openUrl?: string; error?: string; message?: string } | null;
      if (data?.ok && path === "convert" && data.editUrl) {
        router.push(data.editUrl);
        return;
      }
      if (data?.ok) {
        if (path === "dismiss") {
          // Only close the confirm on readable cards (triggerRef isn't attached there);
          // on unreadable cards triggerRef points at the dismissed button, so cancel() would steal focus back.
          if (p) cancel();
          if (cardRef.current) onDismissed(cardRef.current, name);
        }
        router.refresh();
        return;
      }
      if (data?.error === "needs_location" && data.openUrl) {
        router.push(data.openUrl);
        return;
      }
      setMessage(data?.message ?? FAILED[path]);
    } catch {
      setMessage(FAILED[path]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li ref={cardRef} className={cardClass}>
      {/* The name and the three-dot button share one header row (the name
          wraps beside the button); everything under it uses the card's full
          width, so the button no longer reserves a strip down the card (#926). */}
      {p && (
        <div ref={headerRef} className="flex items-start gap-3">
          {/* py-3 centres the name's first 24 px line on the 48 px button and
              leaves 12 px above the details, whether the name wraps or not. */}
          <h4 id={nameId} className={`${cardNameClass} min-w-0 flex-1 py-3`}>
            {p.name}
          </h4>
          {/* disabled: while one choice runs, the three-dot button itself is off (it keeps focus). */}
          <AdminRowMenu
            labelledBy={nameId}
            disabled={busy}
            items={[
              { label: "Make it a draft event", onSelect: () => void act("convert") },
              { label: "Dismiss", onSelect: ask, danger: true },
            ]}
          />
        </div>
      )}
      <div className="flex flex-col gap-4 sm:flex-row">
        {item.hasFlyer && (
          // eslint-disable-next-line @next/next/no-img-element -- a session-only admin route; next/image would need it as a remote pattern
          <img
            src={`/api/admin/event-submissions/${encodeURIComponent(item.id)}/flyer`}
            alt="Submitted event flyer"
            width={160}
            height={208}
            loading="lazy"
            className="h-auto w-full max-w-[160px] self-start rounded-[var(--radius-sm)] border border-[var(--color-bone-200)]"
          />
        )}
        <div className="min-w-0 flex-1 space-y-2 text-sm text-[var(--color-ink-700)]">
          {p ? (
            <>
              <p>Hosted by {p.host}</p>
              <p>
                <EventWhen startsAt={p.startsAt} endsAt={p.endsAt} /> (Pueblo time)
              </p>
              <p>
                {p.venueName && <span className="font-medium text-[var(--color-ink-900)]">{p.venueName}, </span>}
                {p.address}
              </p>
              <p className="whitespace-pre-line">{p.description}</p>
              {p.whatToBring && (
                <p className="whitespace-pre-line">
                  <span className={fieldLabelClass}>Bring </span>
                  {p.whatToBring}
                </p>
              )}
              {p.linkUrl && (
                <p>
                  <span className={fieldLabelClass}>Link ({p.linkLabel}) </span>
                  {/* A web address may wrap anywhere; the words beside it are not broken mid-word.
                      Linked so the sender's page can be checked; only http(s) becomes a link. */}
                  {link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className={`${tapLinkClass} [overflow-wrap:anywhere]`}>
                      {p.linkUrl}
                    </a>
                  ) : (
                    <span className="[overflow-wrap:anywhere]">{p.linkUrl}</span>
                  )}
                </p>
              )}
            </>
          ) : (
            <p className="text-[var(--color-danger)]">This submission can&rsquo;t be read. Dismiss it.</p>
          )}
          {/* overflow-wrap:anywhere: an unbroken email address must not push the card wider than a phone. */}
          <p className="[overflow-wrap:anywhere] text-[var(--color-ink-500)]">
            Sent by {item.submitterName} &lt;{item.submitterEmail}&gt; on <span className="whitespace-nowrap">{formatEventWhen(item.createdAt)}</span>
          </p>
        </div>
      </div>
      {message && (
        <p role="alert" className={`mt-3 ${failureLineClass}`}>
          {message}
        </p>
      )}
      {!p && (
        <button ref={triggerRef} type="button" hidden={asking} onClick={ask} className={`mt-3 ${secondaryButtonClass}`}>
          Dismiss
        </button>
      )}
      {asking && (
        <div className="mt-3">
          <AdminConfirm
            title={`Dismiss ${name}?`}
            confirmLabel="Dismiss"
            busyLabel="Dismissing…"
            tone="danger"
            busy={busy}
            onConfirm={() => void act("dismiss")}
            onCancel={p ? cancelDismiss : cancel}
          >
            It cannot be brought back.
          </AdminConfirm>
        </div>
      )}
    </li>
  );
}

export default function EventSubmissionsList({ items }: { items: PendingEventSubmission[] }) {
  const [announced, setAnnounced] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  // The dismissed card leaves on the refresh, taking focus with it, so focus
  // moves first to the card beside it, or to the heading when none is left.
  function dismissed(card: HTMLLIElement, name: string) {
    const next = (card.nextElementSibling ?? card.previousElementSibling)?.querySelector("button");
    (next ?? headingRef.current)?.focus();
    setAnnounced(`Dismissed ${name}.`);
  }

  // Kept after the last one goes, so the focused heading and the announcement stay.
  if (items.length === 0 && !announced) return null;
  return (
    <section aria-labelledby="event-submissions-heading">
      <h3 ref={headingRef} id="event-submissions-heading" tabIndex={-1} className={`${sectionTitleClass} mb-3`}>
        Sent in by the public
      </h3>
      <p aria-live="polite" className="sr-only">
        {announced}
      </p>
      <ul className="space-y-3">
        {items.map((item) => (
          <SubmissionCard key={item.id} item={item} onDismissed={dismissed} />
        ))}
      </ul>
    </section>
  );
}
