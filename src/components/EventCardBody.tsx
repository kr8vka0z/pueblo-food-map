"use client";

/**
 * Special-event card body rendered inside `BottomSheet` (`layout="sheet"`),
 * `EventPanel` (`layout="panel"`), and the public "Share an event" live preview
 * (`preview={true}`, showing muted placeholders for unfilled fields). Plain text
 * only; action URLs are gated on `safeUrl()`.
 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  CalendarPlus,
  Check,
  ChevronRight,
  CircleCheck,
  ClipboardCheck,
  Globe,
  HandHelping,
  Heart,
  MapPin,
  Navigation,
  Share2,
  Ticket,
  X,
  type LucideIcon,
} from "lucide-react";
import { t, type Locale } from "@/lib/i18n";
import { googleMapsUrl } from "@/lib/googleMapsUrl";
import { formatMiles, haversineMiles } from "@/lib/distance";
import { EVENT_LINK_LABELS, type EventLinkLabel } from "@/lib/adminEventValidation";
import { eventAction, eventBadge, eventText, eventWhen, localizeEvent } from "@/lib/eventCard";
import { downloadEventCalendar } from "@/lib/eventCalendar";
import EventFlyer from "@/components/EventFlyer";
import type { PublicEventDetail } from "@/lib/events";
import { HIDDEN_UNTIL_FOCUS, PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { eventShareUrl, shareLink } from "@/lib/share";
import { track, EVENTS } from "@/lib/analytics";
import { useMinuteClock } from "@/lib/useMinuteClock";

export interface EventCardBodyProps {
  event: PublicEventDetail;
  locale: Locale;
  /** Visitor's real position (never the Pueblo-center fallback), or null. */
  userLocation: { lat: number; lng: number } | null;
  headingId: string;
  onClose: () => void;
  onSeeOpenNow: () => void;
  layout?: "sheet" | "panel";
  /** "sheet" only: grab-bar expanded state. */
  expanded?: boolean;
  /** "sheet" only: expand when tapping the collapsed peek or "Read more". */
  onRequestExpand?: () => void;
  /** "sheet" only: id referenced by the grab bar's `aria-controls`. */
  detailSectionId?: string;
  /** "sheet" only: return focus as soon as the close animation starts. */
  closing?: boolean;
  className?: string;
  /** Renders placeholders for empty fields on the public "Share an event" page. */
  preview?: boolean;
}

const SECONDARY_BUTTON =
  "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[var(--radius-md)] " +
  "border border-[var(--color-bone-300)] bg-[var(--color-bone-50)] px-3 text-sm font-semibold " +
  "text-[var(--color-ink-700)] transition-colors hover:bg-[var(--color-sage-100)] touch-manipulation " +
  PRESS_FEEDBACK +
  " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]";

const SECTION_HEADING = "mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-400)]";

const ACTION_ICONS: Record<EventLinkLabel, LucideIcon> = {
  website: Globe,
  signup: ClipboardCheck,
  tickets: Ticket,
  rsvp: CircleCheck,
  volunteer: HandHelping,
  donate: Heart,
  custom: Globe,
};

export default function EventCardBody({
  event,
  locale,
  userLocation,
  headingId,
  onClose,
  onSeeOpenNow,
  layout = "panel",
  expanded = true,
  onRequestExpand,
  detailSectionId,
  closing = false,
  className = "",
  preview = false,
}: EventCardBodyProps) {
  const now = useMinuteClock();
  const text = localizeEvent(event, locale);
  const cancelled = event.status === "cancelled";
  const timeless = preview && !(Date.parse(event.ends_at) > Date.parse(event.starts_at));
  const badge = eventBadge(event, now, locale);
  const active = !cancelled && (timeless || badge.phase !== "ended");
  const when = timeless ? null : eventWhen(event, locale);
  const action = eventAction(event, locale);
  const placeholder = (key: string) => <span className="italic text-[var(--color-ink-400)]">{t(`events.card.preview.${key}`, locale)}</span>;
  const isSheet = layout === "sheet";
  const flyer = event.flyer ? (
    <EventFlyer key={event.flyer.src} flyer={event.flyer} alt={eventText(event.flyer.alt, event.flyer.alt_es, locale) || text.name} />
  ) : null;

  // Sheet focus management (DesktopSidePanel handles panel focus). Capture the
  // opening pin before moving focus; Safari doesn't focus tapped buttons, so
  // fall back to the active event pin.
  const returnFocusRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!isSheet) return;
    const focused = document.activeElement;
    returnFocusRef.current =
      focused instanceof HTMLElement && focused !== document.body
        ? focused
        : document.querySelector<HTMLElement>('.pfm-event-pin[aria-pressed="true"]');
  }, [isSheet]);
  // Return focus when `closing` flips true (while the sheet is still sliding away).
  useEffect(() => {
    if (!isSheet || closing) return;
    document.getElementById(headingId)?.focus({ preventScroll: true });
    return () => {
      const el = returnFocusRef.current;
      if (el?.isConnected) queueMicrotask(() => el.focus({ preventScroll: true }));
    };
  }, [isSheet, headingId, closing]);

  // Only "Read more" unclamps About (expanding the sheet leaves it clamped);
  // collapsing the sheet re-clamps it.
  const [aboutOpen, setAboutOpen] = useState(false);
  const [prevExpanded, setPrevExpanded] = useState(expanded);
  if (expanded !== prevExpanded) {
    setPrevExpanded(expanded);
    if (isSheet && !expanded) setAboutOpen(false);
  }
  const aboutClamped = !aboutOpen;
  const aboutRef = useRef<HTMLParagraphElement | null>(null);
  // Measured only while clamped so "Read more" toggles in the same render as the clamp flip.
  // ponytail: not re-measured on viewport resize or orientation change; add a ResizeObserver if needed.
  const [aboutOverflows, setAboutOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = aboutRef.current;
    if (aboutClamped && el) setAboutOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [aboutClamped, text.description]);
  const aboutCut = aboutClamped && aboutOverflows;

  const [copied, setCopied] = useState(false);
  const [manualLink, setManualLink] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
  }, []);
  async function handleShare() {
    void track(EVENTS.EVENT_SHARED, { eventId: event.id });
    const url = eventShareUrl(event.id, locale);
    const result = await shareLink({ url, title: text.name, text: `${text.name}: Pueblo Food Map` });
    if (result === "unsupported") setManualLink(url);
    if (result !== "copied") return;
    if (copiedTimer.current !== null) clearTimeout(copiedTimer.current);
    setCopied(true);
    copiedTimer.current = setTimeout(() => {
      setCopied(false);
      copiedTimer.current = null;
    }, 2000);
  }

  const badgeClass = cancelled
    ? "border-[var(--color-clay-500)] bg-[var(--color-clay-100)] text-[var(--color-clay-700)]"
    : badge.phase === "live"
      ? "border-[var(--color-event-pin)] bg-[var(--color-event-outline)] text-[var(--color-bone-50)] font-bold"
      : badge.phase === "upcoming"
        ? "border-[var(--color-event-outline)] bg-[var(--color-bone-50)] text-[var(--color-event-outline)]"
        : "border-[var(--color-bone-300)] bg-[var(--color-bone-200)] text-[var(--color-ink-700)]";

  // Countdown badge intentionally omits aria-live so minute ticks aren't announced.
  const topRow = preview && timeless ? null : (
    <div className="flex items-start justify-between gap-3">
      <p
        data-testid="event-badge"
        data-phase={cancelled ? "cancelled" : badge.phase}
        className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1 text-sm font-semibold ${badgeClass}`}
      >
        {badge.phase === "live" && !cancelled && (
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-event-pin)]" />
        )}
        {cancelled ? t("events.card.cancelled", locale) : badge.text}
      </p>
      {!preview && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t("events.card.closeAria", locale)}
          className={
            (isSheet ? HIDDEN_UNTIL_FOCUS + " " : "-mr-3 -mt-2 ") +
            "flex h-12 w-12 shrink-0 items-center justify-center rounded-md " +
            "text-[var(--color-ink-500)] transition-colors hover:bg-[var(--color-sage-100)] touch-manipulation " +
            PRESS_FEEDBACK +
            " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
          }
        >
          <X size={18} aria-hidden />
        </button>
      )}
    </div>
  );

  const heading = (
    <div>
      <h2
        id={headingId}
        tabIndex={-1}
        className="text-2xl font-normal leading-tight text-[var(--color-ink-900)] outline-none"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {text.name || (preview && placeholder("name"))}
      </h2>
      {text.host ? (
        <p className="mt-1 text-sm text-[var(--color-ink-500)]">{t("events.card.hostedBy", locale, { host: text.host })}</p>
      ) : (
        preview && <p className="mt-1 text-sm">{placeholder("host")}</p>
      )}
    </div>
  );

  const statusNote = cancelled ? (
    <p className="whitespace-pre-line text-sm font-medium text-[var(--color-clay-700)]">
      {text.cancelNote || t("events.card.cancelledNoNote", locale)}
    </p>
  ) : !active ? (
    <p className="text-sm text-[var(--color-ink-700)]">{t("events.card.endedHelp", locale)}</p>
  ) : null;

  const whenBlock = (
    <section aria-labelledby={`${headingId}-when`}>
      <h3 id={`${headingId}-when`} className={SECTION_HEADING}>{t("events.card.when", locale)}</h3>
      {when ? (
        <>
          <p className="text-base font-semibold text-[var(--color-ink-900)]">{when.day}</p>
          <p className="text-sm text-[var(--color-ink-700)]">{when.time}</p>
        </>
      ) : (
        <p className="text-sm">{placeholder("when")}</p>
      )}
    </section>
  );

  const distance =
    active && userLocation
      ? `${formatMiles(haversineMiles(userLocation, { lat: event.lat, lng: event.lng }))} ${t("distance.fromYou", locale)}`
      : null;
  const whereBlock = (
    <section aria-labelledby={`${headingId}-where`}>
      <h3 id={`${headingId}-where`} className={SECTION_HEADING}>{t("events.card.where", locale)}</h3>
      <div className="flex gap-2">
        <MapPin size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--color-ink-400)]" />
        <div>
          {event.venue_name?.trim() && (
            <p className="text-sm font-semibold text-[var(--color-ink-900)]">{event.venue_name.trim()}</p>
          )}
          <p className="text-sm text-[var(--color-ink-700)]">{event.address || (preview && placeholder("where"))}</p>
          {distance && <p className="mt-0.5 font-mono text-xs text-[var(--color-ink-500)]">{distance}</p>}
        </div>
      </div>
    </section>
  );

  const aboutBlock = preview && !text.description ? (
    <section aria-labelledby={`${headingId}-about`}>
      <h3 id={`${headingId}-about`} className={SECTION_HEADING}>{t("events.card.about", locale)}</h3>
      <p className="text-sm">{placeholder("about")}</p>
    </section>
  ) : text.description ? (
    <section aria-labelledby={`${headingId}-about`}>
      <h3 id={`${headingId}-about`} className={SECTION_HEADING}>{t("events.card.about", locale)}</h3>
      <p
        ref={aboutRef}
        className={
          // pointer-events-none while clamped: on iOS Safari a flick starting on clipped overflowing text won't scroll the sheet.
          "whitespace-pre-line text-sm leading-relaxed text-[var(--color-ink-700)]" +
          (aboutClamped ? " line-clamp-3 pointer-events-none" : "")
        }
      >
        {text.description}
      </p>
      {aboutCut && (
        <button
          type="button"
          onClick={() => {
            setAboutOpen(true);
            if (isSheet && !expanded) onRequestExpand?.();
          }}
          className={
            // ::before extends the tap target to 48px without adding vertical height to the first view.
            "relative mt-1 py-1 text-sm font-semibold text-[var(--color-sage-600)] underline underline-offset-2 " +
            "before:absolute before:inset-x-0 before:-inset-y-2.5 hover:text-[var(--color-sage-700)] touch-manipulation " +
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
          }
        >
          {t("events.card.readMore", locale)}
        </button>
      )}
    </section>
  ) : null;

  const ActionIcon = action ? ACTION_ICONS[action.kind] : null;
  const previewKind = EVENT_LINK_LABELS.find((l) => l === event.link_label && l !== "custom") ?? "website";
  const PreviewIcon = ACTION_ICONS[previewKind];
  const actionButton =
    preview && active && !action ? (
      <div
        data-testid="event-action-placeholder"
        aria-hidden
        className="flex min-h-[60px] w-full items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-sage-600)] px-4 py-2 text-white opacity-45"
      >
        <PreviewIcon size={22} className="shrink-0" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-base font-bold">
            {t(`events.card.action.${previewKind}`, locale)}
          </span>
          <span className="block truncate text-xs text-[var(--color-sage-100)]">{t("events.card.preview.link", locale)}</span>
        </span>
      </div>
    ) : active && action && ActionIcon ? (
      <a
        data-testid="event-action"
        href={action.href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("events.card.actionAria", locale, { label: action.label, site: action.site })}
        className={
          "flex min-h-[60px] w-full items-center gap-3 rounded-[var(--radius-md)] bg-[var(--color-sage-600)] px-4 py-2 " +
          "text-white transition-colors hover:bg-[var(--color-sage-700)] touch-manipulation " +
          PRESS_FEEDBACK +
          " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2"
        }
      >
        <ActionIcon size={22} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 leading-tight">
          <span className="block text-base font-bold">{action.label}</span>
          <span className="block truncate text-xs text-[var(--color-sage-100)]">{action.site}</span>
        </span>
        <ChevronRight size={18} aria-hidden className="shrink-0" />
      </a>
    ) : null;

  const bringBlock = text.whatToBring ? (
    <section
      aria-labelledby={`${headingId}-bring`}
      className="rounded-[var(--radius-md)] border border-[var(--color-sage-500)] bg-[var(--color-sage-50)] p-3"
    >
      <h3 id={`${headingId}-bring`} className="mb-1 text-sm font-semibold text-[var(--color-sage-700)]">
        {t("events.card.bring", locale)}
      </h3>
      <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--color-ink-900)]">{text.whatToBring}</p>
    </section>
  ) : null;

  const directionsButton = preview ? (
    active ? (
      <div
        data-testid="event-directions-preview"
        aria-hidden
        className={
          "flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--color-event-pin)] " +
          "px-4 py-3 text-base font-bold text-[var(--color-event-outline)]" +
          (event.address ? "" : " opacity-45")
        }
      >
        <Navigation size={18} />
        {t("events.card.directions", locale)}
      </div>
    ) : null
  ) : active ? (
    <a
      href={googleMapsUrl(event.lat, event.lng)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("events.card.directionsAria", locale, { name: text.name })}
      className={
        "flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] " +
        "bg-[var(--color-event-pin)] px-4 py-3 text-base font-bold text-[var(--color-event-outline)] " +
        "transition-colors touch-manipulation " +
        PRESS_FEEDBACK +
        " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-event-outline)] focus-visible:ring-offset-2"
      }
    >
      <Navigation size={18} aria-hidden />
      {t("events.card.directions", locale)}
    </a>
  ) : null;

  const secondaryButtons = active && !preview ? (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <button type="button" onClick={handleShare} className={SECONDARY_BUTTON}>
          {copied ? <Check size={16} aria-hidden /> : <Share2 size={16} aria-hidden />}
          {copied ? t("events.card.shareCopied", locale) : t("events.card.share", locale)}
        </button>
        <button
          type="button"
          data-attr="event-calendar"
          onClick={() => {
            void track(EVENTS.EVENT_CALENDAR_ADDED, { eventId: event.id, surface: "map" });
            downloadEventCalendar(event, locale);
          }}
          className={SECONDARY_BUTTON}
        >
          <CalendarPlus size={16} aria-hidden />
          {t("events.card.calendar", locale)}
        </button>
      </div>
      {/* Always mounted outside the button so screen readers announce text changes reliably. */}
      <span className="sr-only" role="status">{copied ? t("events.card.shareCopied", locale) : ""}</span>
      {manualLink && (
        <p className="text-sm text-[var(--color-ink-700)]">
          {t("events.card.shareManual", locale)}{" "}
          <span className="break-all font-mono text-xs select-all">{manualLink}</span>
        </p>
      )}
    </div>
  ) : null;

  const openNowButton = !active && !preview ? (
    <button
      type="button"
      onClick={onSeeOpenNow}
      className={
        "flex min-h-12 w-full items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-sage-600)] " +
        "px-4 text-base font-semibold text-[var(--color-bone-50)] transition-colors hover:bg-[var(--color-sage-700)] " +
        "touch-manipulation " + PRESS_FEEDBACK +
        " focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2"
      }
    >
      {t("events.card.seeOpenNow", locale)}
    </button>
  ) : null;

  if (isSheet) {
    return (
      <div className={`flex flex-col ${className}`}>
        <div className="flex flex-col gap-3 px-5 pt-2">
          {topRow}
          {heading}
          {statusNote}
          {whenBlock}
          {aboutBlock}
          {actionButton}
          {openNowButton}
        </div>
        {/* Full height so ScrollSheet measures it; `data-peek-px` sets the collapsed peek. */}
        <div
          id={detailSectionId}
          data-peek-px="96"
          onClick={!expanded ? onRequestExpand : undefined}
          className={"relative px-5 pt-3 " + (expanded ? "" : "cursor-pointer")}
        >
          {/* `inert` while collapsed hides half-shown controls from Tab/AT while taps still bubble to expand. */}
          <div className="flex flex-col gap-4" inert={!expanded}>
            {/* Flyer sits below the fold on phone so it never shifts the badge/name mid-swipe. */}
            {flyer}
            {whereBlock}
            {bringBlock}
            {secondaryButtons}
            {directionsButton}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-4 p-4 ${className}`}>
      {flyer}
      {topRow}
      {heading}
      {statusNote}
      {whenBlock}
      {aboutBlock}
      {actionButton}
      {whereBlock}
      {bringBlock}
      {openNowButton}
      {secondaryButtons}
      {directionsButton}
    </div>
  );
}
