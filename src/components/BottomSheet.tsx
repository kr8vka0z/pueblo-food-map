"use client";

/**
 * Phone card bottom sheet (`ScrollSheet` for normal/revealed cards; fixed
 * `[data-route-strip-sheet]` bar while a walking route is active).
 *
 * Detail sections stay mounted (`inert` while collapsed) so tests assert
 * `aria-expanded` rather than visibility. Dismiss via Escape (gated on
 * `isNativeDialogOpen()` + `claimEscape()`), swipe down, or keyboard-only close
 * button; while a walking route is active, Escape and swipe-down collapse back
 * to the route strip instead of closing.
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

const EventCardBody = dynamic(() => import("@/components/EventCardBody"), { ssr: false });

function BoxCardLoading({ locale: localeProp }: { locale?: Locale }) {
  // dynamic()'s `loading` receives no props, so read context when omitted.
  const { locale: ctxLocale } = useLocale();
  const locale = localeProp ?? ctxLocale;
  return (
    <div className="px-5 pt-5 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <p className="text-sm text-[var(--color-ink-500)]">{t("box.cardLoading", locale)}</p>
    </div>
  );
}

// Module-level dynamic import so BoxCardBody never remounts mid-check-in.
// Omit `ssr: false` (already inside client-only MapWrapper) so cached opens don't
// flash the loading fallback for a frame.
const BoxCardBody = dynamic(() => import("@/components/BoxCardBody"), {
  loading: () => <BoxCardLoading />,
});

// Matches ScrollSheet's smooth close slide before dropping the held card.
const SHEET_CLOSE_MS = 600;

interface BottomSheetProps {
  venue: (Venue & { distanceMiles?: number }) | null;
  /** Mutually exclusive with `venue`. */
  event?: PublicEventDetail | null;
  userLocation?: { lat: number; lng: number } | null;
  onSeeOpenNow?: () => void;
  eventHere?: EventHere | null;
  /**
   * Full blessing-box record; passed separately from `venue` (which is the
   * map's `Venue` union shape) so non-box cards stay decoupled from box-only
   * fields and `BoxCardBody` can be lazy-loaded. Null/undefined until
   * MapWrapper's box fetch resolves.
   */
  box?: PublicBlessingBox | null;
  onCheckinSuccess?: (result: { status: BoxStatus; lastFilledAt: string | null; kind: CheckinKind }) => void;
  onClose: () => void;
  onExpandedChange?: (expanded: boolean) => void;
  /** Guided tour override; undefined leaves the grab bar in charge. */
  forceExpanded?: boolean;
  /** Guided tour lock (blocks hit-tested taps and screen-reader activation). */
  inert?: boolean;
  /** Override locale for testing; defaults to LocaleContext. */
  locale?: Locale;
  walk?: Walk;
}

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

  // Hold the last non-null selection while ScrollSheet slides closed so closing
  // doesn't blank the card mid-animation.
  const open = venueProp !== null || eventProp !== null;
  const [held, setHeld] = useState({ venue: venueProp, event: eventProp, box: boxProp, eventHere: eventHereProp });
  if (
    open &&
    (held.venue !== venueProp || held.event !== eventProp || held.box !== boxProp || held.eventHere !== eventHereProp)
  ) {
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
    // setExpandedState is re-made per render; only `forceExpanded` should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceExpanded]);
  // Shared id for `aria-controls`; venue, box, and event bodies are mutually exclusive.
  const DETAIL_SECTION_ID = "bottomsheet-detail";

  const [singleSnap, setSingleSnap] = useState(false);
  function handleRest(resting: Resting) {
    if (resting === "closed") {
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

  // Defaults to `!isWalkRouteActive` so mounting with an active route starts on
  // the strip. Adjust on prop transition during render (not an effect) so
  // tapping "Show card" isn't fought by unrelated re-renders.
  const [cardRevealed, setCardRevealed] = useState(!isWalkRouteActive);
  const [prevRouteActive, setPrevRouteActive] = useState(isWalkRouteActive);
  if (isWalkRouteActive !== prevRouteActive) {
    setPrevRouteActive(isWalkRouteActive);
    setCardRevealed(!isWalkRouteActive);
  }

  const overlayId = useOverlayStackId(open);
  const isBox = venue?.category === "blessing_box";
  const showStrip = open && venue !== null && isWalkRouteActive && !cardRevealed;
  // Hide grab bar while a box record is still loading (nothing below the fold yet).
  const showGrabBar = (venue !== null || event !== null) && !showStrip && (!isBox || box != null);

  // Stay drawn when `singleSnap` is true: removing the bar shrinks the sheet and
  // flips `singleSnap` back to false (render loop). `pointer-events-none` lets
  // swipe-down touches pass through the disabled button to ScrollSheet.
  const grabBar = showGrabBar && (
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
                  <BoxCardBody
                    box={box}
                    onCheckinSuccess={onCheckinSuccess}
                    className="pb-[max(1rem,env(safe-area-inset-bottom))]"
                    photoRadiusClassName="rounded-t-[var(--radius-xl)]"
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
  const description = venue
    ? `${t(`category.full.${venue.category}`, locale)}, ${displayAddress(venue)}`
    : event
      ? event.address
      : t("detail.venueDetailsPanel", locale);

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
        if (isNativeDialogOpen()) return;
        if (!claimEscape(overlayId, e)) return;
        if (isWalkRouteActive) {
          e.preventDefault();
          setCardRevealed(false);
          return;
        }
        onClose();
      }}
      detailId={DETAIL_SECTION_ID}
      contentKey={venue?.id ?? event?.id ?? "empty"}
      // EventCardBody focuses its own heading.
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
