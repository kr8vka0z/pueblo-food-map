"use client";

/**
 * BottomSheet v7 (#976) — the phone card sheet, Maps-style (#666 grab bar).
 *
 * Two native containers (no vaul/Radix drawer):
 *   - every card (normal or revealed during a walking route): ScrollSheet.tsx,
 *     whose movement is the browser's own scrolling with CSS scroll snap at the
 *     resting heights, so one swipe grows the sheet and keeps scrolling the
 *     details with native momentum;
 *   - walking route strip (#509): a fixed bottom bar (`[data-route-strip-sheet]`)
 *     pinned above `env(safe-area-inset-bottom)` with no JS snap-point math.
 *
 * A boolean `expanded` with two resting heights plus closed:
 *   collapsed: the card's first view plus the top of the detail section at
 *              the screen edge (the "peek": 64px for a place, 96 for a box or
 *              event, the detail section's `data-peek-px`)
 *   expanded:  fully open, leaving MAP_PEEK_PX of map above it
 *
 * The grab bar is a real 48×48 `<button>` named Show details / Hide details
 * with `aria-expanded`. The sheet coming to rest, a tap on the bar, a tap on
 * the peek, "Read more" and the tour's `forceExpanded` all drive the SAME
 * `expanded` state. The detail section is ALWAYS mounted (`inert` while
 * collapsed), so the tests assert `aria-expanded` rather than visibility.
 *
 * A blessing-box card gets the SAME bar, but its own reordered layout (#667),
 * `layout="sheet"` on `BoxCardBody` below.
 *
 * Three dismissal paths:
 *   1. Escape key (ScrollSheet's document capture listener) — #527: gated on
 *      `claimEscape()`, so Escape with a higher overlay open on top of this
 *      sheet (Filters, the Menu) never ALSO closes the card underneath — see
 *      overlayRegistry.ts. While a walking route is active and the full card
 *      is revealed, Escape collapses back to the route strip instead of closing.
 *   2. Swipe down from the collapsed card (ScrollSheet: scrolled to closed, or
 *      a slow pull past 100px). There is no scrim, and a tap on the map behind
 *      the sheet does not close it. While a walking route is active, swiping
 *      down collapses back to the route strip instead of closing.
 *   3. The close button: hidden on the phone until it gets keyboard focus
 *      (HIDDEN_UNTIL_FOCUS), so keyboard and screen-reader users keep it as a
 *      direct dismiss path (closes even while a route is active).
 *
 * Route strip (#509): starting a walking route (a box's address tap or an
 * ordinary place's Walk button) swaps from ScrollSheet to the fixed RouteStrip
 * bar so the map and route line stay visible. Tapping "Show card" opens the
 * full card in ScrollSheet; swiping down or pressing Escape collapses back to
 * the route strip; "Clear route" returns to the normal card.
 */

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import { X } from "lucide-react";
import type { Venue } from "@/types/venue";
import { t, type Locale } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { HIDDEN_UNTIL_FOCUS } from "@/lib/interactionStyles";
import { isNativeDialogOpen } from "@/lib/dialogGuard";
import { claimEscape, useOverlayStackId } from "@/lib/overlayRegistry";
import type { Resting } from "@/lib/sheetSnap";
import ScrollSheet from "@/components/ScrollSheet";
import FavoriteButton from "@/components/FavoriteButton";
import ShareButton from "@/components/ShareButton";
import VenueCardBody from "@/components/VenueCardBody";
import { displayAddress } from "@/lib/venueSummary";
import type { Walk } from "@/lib/useWalkingRoute";
import RouteStrip from "@/components/RouteStrip";
import type { BoxStatus, CheckinKind, PublicBlessingBox } from "@/lib/blessingBoxes";
import type { PublicEventDetail } from "@/lib/events";
import { eventText } from "@/lib/eventCard";
import type { EventHere } from "@/components/EventHereLine";

// The special-event card (#759) loads only when an event is opened, so a
// visitor who never taps an event pin downloads none of it.
const EventCardBody = dynamic(() => import("@/components/EventCardBody"), { ssr: false });

/** "Loading…" line shown while the box record or the box card's code is on its way. */
function BoxCardLoading({ locale: localeProp }: { locale?: Locale }) {
  // The dynamic() fallback below gets no props, so it reads the context locale
  // (the same value MapWrapper passes down as BottomSheet's `locale`).
  const { locale: ctxLocale } = useLocale();
  const locale = localeProp ?? ctxLocale;
  return (
    <div className="px-5 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <p className="text-sm text-[var(--color-ink-500)]">{t("box.cardLoading", locale)}</p>
    </div>
  );
}

// #721: the box card (check-in, adopt, photo resize, Turnstile) loads only
// when a box is opened, so a visitor who never taps a box downloads none of
// it. Module-level on purpose: a dynamic() made inside render would be a new
// component each render and remount the card, wiping a half-typed check-in.
// No `ssr: false`: this sheet only ever renders inside the client-only
// MapWrapper, and ssr:false would show "Loading…" for a frame on EVERY box
// open (it waits for a mount effect), not just the first.
const BoxCardBody = dynamic(() => import("@/components/BoxCardBody"), {
  loading: () => <BoxCardLoading />,
});

// The close slide (smooth scroll in ScrollSheet); the held card is dropped right after.
const SHEET_CLOSE_MS = 600;

// ─── Props ───────────────────────────────────────────────────────────────────

interface BottomSheetProps {
  venue: (Venue & { distanceMiles?: number }) | null;
  /**
   * A special event's card (#759) instead of a place's: mutually exclusive with
   * `venue` (MapWrapper keeps one selection at a time). Same sheet, grab bar
   * and dismissal paths; only the body differs.
   */
  event?: PublicEventDetail | null;
  /** The visitor's real position for the event card's distance line, or null. */
  userLocation?: { lat: number; lng: number } | null;
  /** Event card, ended/cancelled: "See places open now". */
  onSeeOpenNow?: () => void;
  /** An upcoming/live event tied to this place (#759): one line that opens its card. */
  eventHere?: EventHere | null;
  /**
   * Full blessing-box record when `venue.category === "blessing_box"` —
   * `venue` itself only carries the plain-Venue fields every marker uses
   * (see toVenue in useBoxesList.ts), so the box-specific card body
   * (status, host note, most-needed, check-ins) needs this separately.
   * `null`/`undefined` while MapWrapper's box fetch hasn't resolved yet —
   * BoxCardBody isn't rendered until it has (see the render below).
   */
  box?: PublicBlessingBox | null;
  /** Forwarded to BoxCardBody's check-in panel — MapWrapper patches its cached box record so the card stays current after close/reopen. */
  onCheckinSuccess?: (result: { status: BoxStatus; lastFilledAt: string | null; kind: CheckinKind }) => void;
  onClose: () => void;
  /** Called when expanded state changes — e.g. to hide overlapping UI when expanded. */
  onExpandedChange?: (expanded: boolean) => void;
  /**
   * Guided tour (#159) only: while set, the card is held expanded (true) or
   * collapsed (false) so the tour can point at a box's below-the-fold
   * buttons. Undefined (the normal case) leaves the grab bar in charge.
   */
  forceExpanded?: boolean;
  /**
   * Guided tour (#159): the tour shows a card here but nothing on it may be
   * pressed, by any means. `inert` also stops a screen reader's double-tap,
   * which reaches the button directly: the tour's tap-catching layer only
   * blocks hit-tested taps.
   */
  inert?: boolean;
  /** Override locale for testing. If omitted, reads from LocaleContext. */
  locale?: Locale;
  /** Walking directions for this card (useWalkingRoute's walkFor). Absent: no Walk route (Walk does nothing, a box address stays a plain link). */
  walk?: Walk;
}

// ─── BottomSheet ─────────────────────────────────────────────────────────────

export default function BottomSheet({
  venue: venueProp,
  event: eventProp = null,
  userLocation = null,
  onSeeOpenNow = () => {},
  eventHere: eventHereProp = null,
  box: boxProp,
  onCheckinSuccess,
  onClose,
  onExpandedChange,
  forceExpanded,
  inert,
  locale: localeProp,
  walk,
}: BottomSheetProps) {
  const { locale: ctxLocale } = useLocale();
  const locale = localeProp ?? ctxLocale;
  const isWalkRouteActive = walk?.isActive ?? false;
  const [expanded, setExpanded] = useState(false);

  // ── Hold the last card while ScrollSheet slides closed (#882 preview feedback) ──
  // Closing clears the selection, so venue/event arrive null the moment a
  // close starts. Rendering that null emptied the card in one frame, so the
  // swipe-down/×/Escape close had nothing to slide away. `open` follows the
  // props; what the card SHOWS is the last non-null selection, held until
  // ScrollSheet's smooth close slide finishes, then dropped so nothing closed
  // stays in the tree.
  const open = venueProp !== null || eventProp !== null;
  const [held, setHeld] = useState({ venue: venueProp, event: eventProp, box: boxProp, eventHere: eventHereProp });
  if (
    open &&
    (held.venue !== venueProp || held.event !== eventProp || held.box !== boxProp || held.eventHere !== eventHereProp)
  ) {
    // React's "adjust state while rendering" pattern: tracks the live selection, never lags it.
    setHeld({ venue: venueProp, event: eventProp, box: boxProp, eventHere: eventHereProp });
  }
  const shown = open ? { venue: venueProp, event: eventProp, box: boxProp, eventHere: eventHereProp } : held;
  const venue = shown.venue;
  const event = shown.event ?? null;
  const box = shown.box;
  const eventHere = shown.eventHere ?? null;
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setHeld({ venue: null, event: null, box: undefined, eventHere: null }), SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open]);

  // ── Expanded state ───────────────────────────────────────────────────────
  // One function, one state — ScrollSheet settling, the grab bar's tap, the
  // peek's tap and "Read more" all funnel through this so
  // `expanded`/`onExpandedChange` never have a second writer.
  function setExpandedState(next: boolean) {
    setExpanded((prev) => {
      if (next === prev) return prev;
      onExpandedChange?.(next);
      return next;
    });
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a prop-driven override, applied when it changes
    if (forceExpanded !== undefined) setExpandedState(forceExpanded);
    // setExpandedState is a plain function re-made per render; the override is the trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceExpanded]);
  // Shared by the grab bar's aria-controls and the detail section it points
  // at — one literal id, not two, because box and ordinary-venue detail
  // sections are mutually exclusive within a single BottomSheet instance
  // (never both rendered at once), so there's no real collision risk in
  // reusing it as BoxCardBody's own below-the-fold section id too.
  const DETAIL_SECTION_ID = "bottomsheet-detail";

  // ── Card mode: the native scroll sheet (ScrollSheet.tsx, #923) ──────────
  // The sheet's movement is the browser's own scrolling; ScrollSheet reports
  // where it came to rest and follows `expanded` when the grab bar, the peek,
  // "Read more" or the tour change it. One measured resting height (a short
  // card, or a first view taller than the sheet): every card body is laid out
  // as expanded and the grab bar, which would toggle nothing, is drawn but
  // disabled (see the bar below).
  const [singleSnap, setSingleSnap] = useState(false);
  function handleRest(resting: Resting) {
    if (resting === "closed") {
      // #509: while a walking route is active, swiping the revealed card down
      // collapses back to the fixed route strip instead of closing/clearing.
      if (isWalkRouteActive) setCardRevealed(false);
      else onClose();
    } else {
      setExpandedState(resting === "full");
    }
  }
  function requestExpand() {
    setExpandedState(true);
  }
  function toggleExpanded() {
    setExpandedState(!expanded);
  }
  const cardExpanded = expanded || singleSnap;

  // ── Route strip (#509) ──────────────────────────────────────────────────
  // cardRevealed: true = full card showing, false = strip. Defaults to the
  // OPPOSITE of isWalkRouteActive at first render — if a BottomSheet ever
  // mounts with a route already active (deep link, or this exact prop
  // combination in a test), it should open straight to the strip, matching
  // "starting a route shows the strip" instead of needing a follow-up render
  // to catch up.
  //
  // prevRouteActive + the render-time comparison below is React's own
  // "adjusting state when a prop changes" pattern (not a useEffect) — it
  // reacts ONLY on an actual isWalkRouteActive transition, not every
  // re-render, so tapping "Show card" isn't immediately fought by a
  // re-render that still sees isWalkRouteActive=true. Doing this as a
  // useEffect (setState inside an effect body) is exactly what
  // MapWrapper.tsx's own walking-route-clear effect works around with
  // queueMicrotask (see that file's own comment) — the render-time variant
  // has no such rule to satisfy since it isn't in an effect at all.
  const [cardRevealed, setCardRevealed] = useState(!isWalkRouteActive);
  const [prevRouteActive, setPrevRouteActive] = useState(isWalkRouteActive);
  if (isWalkRouteActive !== prevRouteActive) {
    setPrevRouteActive(isWalkRouteActive);
    // Route just started -> strip (cardRevealed=false). Route just cleared
    // -> always back to the full card (cardRevealed=true), regardless of
    // whether the strip or the full card was showing when it cleared.
    setCardRevealed(!isWalkRouteActive);
  }

  // #527: registers this sheet into the shared overlay-escape stack (see
  // overlayRegistry.ts) so ScrollSheet's capture-phase Escape listener can tell
  // whether a higher overlay (Filters, the Menu) is open on top of it.
  const overlayId = useOverlayStackId(open);
  const isBox = venue?.category === "blessing_box";
  const showStrip = open && venue !== null && isWalkRouteActive && !cardRevealed;
  // #666/#667: the grab bar needs SOMETHING to expand into. An ordinary
  // venue always has a detail section; a box only once its record has
  // actually loaded (the `box.cardLoading` fallback below has no content to
  // peek at, so it keeps today's no-bar behavior rather than a bar that
  // toggles nothing).
  const showGrabBar = (venue !== null || event !== null) && !showStrip && (!isBox || box != null);

  // ── Pieces shared by both containers ─────────────────────────────────────
  // Grab bar (#666): a real 48×48 button. A tap toggles; in card mode a drag
  // that starts on it is just the sheet's own scroll (no click fires). Sits
  // OUTSIDE the card body so it never scrolls away (ScrollSheet pins it).
  const grabBar = showGrabBar && (
          // One resting height (a card whose first view fills the sheet, which a
          // blessing box's check-in does on a real phone): the bar toggles
          // nothing, so the button is disabled and hidden from screen readers,
          // but it stays DRAWN. It is still the handle a swipe down closes the
          // sheet from, and Kyle saw box cards without it while places had it
          // (#917 round 3). It keeps its space either way: removing it moved
          // the content up, which changed the measurement back to two heights,
          // which brought the bar back: a render loop ("Maximum update depth",
          // iOS simulator). `pointer-events-none` while disabled: a touch on the
          // bar then lands on the sheet itself, so the swipe down still scrolls
          // the track (a disabled control may swallow touch events in some
          // browsers, and ScrollSheet needs the touchstart/touchend).
          <div className="flex shrink-0 justify-center pt-2 pb-1" aria-hidden={singleSnap || undefined}>
            <button
              type="button"
              disabled={singleSnap}
              aria-expanded={expanded}
              aria-controls={DETAIL_SECTION_ID}
              aria-label={t(expanded ? "detail.hideDetails" : "detail.showDetails", locale)}
              onClick={toggleExpanded}
              className={
                "flex h-12 w-12 items-center justify-center rounded-md " +
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] " +
                PRESS_FEEDBACK +
                (singleSnap ? " pointer-events-none" : "")
              }
            >
              <span aria-hidden className="h-[5px] w-10 rounded-full bg-[var(--color-bone-300)]" />
            </button>
          </div>
        );

  const cardBody = (
    <>
          {event && !venue && (
            <div data-sheet-scroller="">
              {/* data-sheet-content: #882's measured wrapper; nothing selects it since #923 (ScrollSheet measures its own [data-sheet], ARCHITECTURE.md "Phone card sheet"). */}
              <div data-sheet-content="">
                <EventCardBody
                  event={event}
                  locale={locale}
                  userLocation={userLocation}
                  headingId={`event-card-title-${event.id}`}
                  onClose={onClose}
                  onSeeOpenNow={onSeeOpenNow}
                  layout="sheet"
                  expanded={cardExpanded}
                  onRequestExpand={requestExpand}
                  detailSectionId={DETAIL_SECTION_ID}
                  closing={!open}
                  className="pb-[max(1rem,env(safe-area-inset-bottom))]"
                />
              </div>
            </div>
          )}

          {venue && (
            <div data-sheet-scroller="">
              <div data-sheet-content="">
              {isBox ? (
                box ? (
                  // Card-redesign (2026-09-19): BoxCardBody now owns the
                  // WHOLE box card — photo, sponsor band, badge, name,
                  // address-as-directions-link, most-needed, host note,
                  // check-in panel, footer — not just the content below a
                  // caller-rendered header (see that component's own
                  // header). No px-5/pt-5 padding wrapper here: the photo
                  // needs to sit flush against the sheet's own
                  // rounded-t-xl top edge, so BoxCardBody pads its own body
                  // internally and only the photo itself stays full-bleed.
                  <BoxCardBody
                    box={box}
                    onCheckinSuccess={onCheckinSuccess}
                    className="pb-[max(1rem,env(safe-area-inset-bottom))]"
                    photoRadiusClassName="rounded-t-[var(--radius-xl)]"
                    // #667: the mobile-only reordered layout — name/status/
                    // address/most-needed/host-note/check-in first, photo +
                    // sponsor band + footer clipped below the fold. `expanded`
                    // is THIS component's own grab-bar state (single source
                    // of truth); `onRequestExpand` is the preview's own tap-
                    // to-expand affordance (#666 accessibility section:
                    // "tapping the cut-off preview also expands").
                    layout="sheet"
                    expanded={cardExpanded}
                    onRequestExpand={requestExpand}
                    detailSectionId={DETAIL_SECTION_ID}
                    walk={walk}
                    actions={
                      <>
                        <ShareButton venueId={venue.id} venueName={venue.name} locale={locale} size={20} isBox />
                        <FavoriteButton venueId={venue.id} venueName={venue.name} locale={locale} size={20} />
                        <button
                          type="button"
                          onClick={onClose}
                          aria-label={t("detail.close", locale)}
                          className={
                            // #882: hidden on the phone (the sheet closes by swiping
                            // down), shown on keyboard focus; same as the venue header's.
                            HIDDEN_UNTIL_FOCUS + " flex items-center justify-center w-12 h-12 rounded-md " +
                            "text-[var(--color-ink-500)] hover:bg-[var(--color-sage-100)] transition-colors " +
                            PRESS_FEEDBACK + " " +
                            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)]"
                          }
                        >
                          <X size={18} aria-hidden />
                        </button>
                      </>
                    }
                  />
                ) : (
                  <BoxCardLoading locale={locale} />
                )
              ) : (
                <VenueCardBody
                  venue={venue}
                  variant="sheet"
                  locale={locale}
                  walk={walk}
                  eventHere={eventHere}
                  onClose={onClose}
                  expanded={cardExpanded}
                  onRequestExpand={requestExpand}
                  detailSectionId={DETAIL_SECTION_ID}
                />
              )}
              </div>
            </div>
          )}
        </>
  );

  const label = venue
    ? `${venue.name} ${t("detail.venueDetails", locale)}`
    : event
      ? eventText(event.name, event.name_es, locale)
      : t("detail.venueDetailsPanel", locale);
  // Same OSM placeholder guard as the visible address line (#590).
  const description = venue
    ? `${t(`category.full.${venue.category}`, locale)}, ${displayAddress(venue)}`
    : event
      ? event.address
      : t("detail.venueDetailsPanel", locale);

  // Walking-route strip (#509/#976): a fixed bottom bar pinned flush above
  // `env(safe-area-inset-bottom)` (`[data-bottom-sheet]`), with no JS
  // snap-point transform math and no iOS toolbar resize wobble.
  if (showStrip && venue) {
    if (typeof document === "undefined") return null;
    const stripDescId = `route-strip-desc-${venue.id}`;
    return createPortal(
      <div
        data-bottom-sheet=""
        data-route-strip-sheet=""
        data-sheet-surface=""
        role="dialog"
        aria-modal="false"
        aria-label={label}
        aria-describedby={stripDescId}
        inert={inert || undefined}
        className={
          "fixed left-0 right-0 z-[800] flex flex-col " +
          "bg-[var(--color-bone-50)] " +
          "rounded-t-[var(--radius-xl)] " +
          "elevation-2 " +
          "focus:outline-none"
        }
      >
        <p id={stripDescId} className="sr-only">
          {description}
        </p>
        <RouteStrip
          venueName={venue.name}
          routeInfo={walk?.info ?? null}
          locale={locale}
          onShowCard={() => setCardRevealed(true)}
          onClearRoute={walk?.onClear}
          walkSteps={walk?.steps}
          activeStepIndex={walk?.activeStepIndex}
          onStepChange={walk?.onStepChange}
        />
      </div>,
      document.body,
    );
  }

  return (
    <ScrollSheet
      open={open}
      expanded={expanded}
      onRest={handleRest}
      onSingleChange={setSingleSnap}
      onEscape={(e) => {
        // #508: a box photo open: Escape closes only the photo.
        if (isNativeDialogOpen()) return;
        // #527/#604: a higher overlay (Filters, the Menu) takes this Escape.
        if (!claimEscape(overlayId, e)) return;
        // #509: while a walking route is active, Escape collapses the revealed
        // card back to the route strip instead of closing/clearing the route.
        if (isWalkRouteActive) {
          e.preventDefault();
          setCardRevealed(false);
          return;
        }
        onClose();
      }}
      detailId={DETAIL_SECTION_ID}
      contentKey={venue?.id ?? event?.id ?? "empty"}
      // The event card moves focus to its own heading (EventCardBody).
      focusName={!event || venue !== null}
      inert={inert}
      label={label}
      description={description}
      header={grabBar}
    >
      {cardBody}
    </ScrollSheet>
  );
}
