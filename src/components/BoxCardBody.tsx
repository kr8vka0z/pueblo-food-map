"use client";

/**
 * Blessing-box card body rendered inside `BottomSheet` (`layout="sheet"`) and
 * `DesktopVenueWindow` (`layout="default"`). Owns the full card top to bottom
 * (photo, status pill, sponsor band, name, address-as-walk-trigger, most-needed,
 * host note, check-in panel, footer) so the photo sits full-bleed against each
 * shell's corner radius. Shows current snapshot only; full timeline lives at
 * `/box/<id>/history`.
 *
 * Walk-route UI (`WalkRouteStatus`) stays on the card without a Drive/Walk bar:
 * the address row itself triggers in-app walking directions so the check-in
 * actions remain primary above the fold.
 */

import { useId, useState } from "react";
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { formatRelativeTime } from "@/lib/relativeTime";
import BoxCheckinPanel from "@/components/BoxCheckinPanel";
import AdoptBoxForm from "@/components/AdoptBoxForm";
import BoxAlertSignupForm from "@/components/BoxAlertSignupForm";
import PhotoViewer from "@/components/PhotoViewer";
import { WalkRouteStatus } from "@/components/DirectionButtons";
import { googleMapsUrl } from "@/lib/googleMapsUrl";
import type { Walk } from "@/lib/useWalkingRoute";
import CategoryLabel from "@/components/CategoryLabel";
import {
  STATUS_DOT_CLASS,
  STATUS_TEXT_CLASS,
  type BoxStatus,
  type CheckinKind,
  type PublicBlessingBox,
} from "@/lib/blessingBoxes";

interface BoxCardBodyProps {
  box: PublicBlessingBox;
  /** "default" = desktop photo-first; "sheet" = phone check-in-first with photo/sponsor below the fold. */
  layout?: "default" | "sheet";
  /** "sheet" only: grab-bar expanded state. */
  expanded?: boolean;
  /** "sheet" only: expand when the collapsed below-the-fold peek is tapped. */
  onRequestExpand?: () => void;
  /** "sheet" only: id referenced by the grab bar's `aria-controls`. */
  detailSectionId?: string;
  onCheckinSuccess?: (result: { status: BoxStatus; lastFilledAt: string | null; kind: CheckinKind }) => void;
  showHistoryLink?: boolean;
  className?: string;
  /** Applied directly to the hero `<img>` so callers don't need `overflow-hidden`. */
  photoRadiusClassName?: string;
  /** Share/Favorite/Close controls owned by the enclosing shell. */
  actions?: React.ReactNode;
  /** Heading DOM id targeted by `DesktopVenueWindow`'s `aria-labelledby`. */
  nameId?: string;
  /** When present, the address triggers an in-app walking route; when absent, it links to Google Maps. */
  walk?: Walk;
}

function StatusPill({ box, locale, overlay }: { box: PublicBlessingBox; locale: Locale; overlay: boolean }) {
  const status = box.box.status;
  // "unknown" always suppresses `lastFilledAt` (which has no 7-day window) so we
  // never display a contradictory "Unknown · filled 3 weeks ago".
  const detail =
    status === "unknown"
      ? t("box.status.unknown.detail", locale)
      : box.box.lastFilledAt
        ? t("box.lastFilled", locale, { time: formatRelativeTime(box.box.lastFilledAt, locale) })
        : t("box.lastFilled.never", locale);
  return (
    <div
      data-testid="box-status-badge"
      className={
        overlay
          // pointer-events-none so taps on the overlaid pill reach the photo lightbox button underneath.
          ? "pointer-events-none absolute left-3 bottom-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full bg-[var(--color-bone-50)] px-3 py-1.5 text-sm font-semibold shadow-sm"
          : "inline-flex w-fit items-center gap-2 rounded-full bg-[var(--color-bone-100)] px-3 py-1.5 text-sm font-semibold"
      }
    >
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${STATUS_DOT_CLASS[status]}`} aria-hidden="true" />
      <span className={`shrink-0 ${STATUS_TEXT_CLASS[status]}`}>{t(`box.status.${status}`, locale)}</span>
      <span className="min-w-0 truncate font-normal text-[var(--color-ink-500)]">· {detail}</span>
    </div>
  );
}

function BoxPhotoHero({
  photo,
  boxName,
  locale,
  photoRadiusClassName,
  open,
  onOpen,
  onClose,
  children,
}: {
  photo: NonNullable<PublicBlessingBox["box"]["latestPhoto"]>;
  boxName: string;
  locale: Locale;
  photoRadiusClassName: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const src = `/api/public/box-photos/${photo.id}`;
  const time = formatRelativeTime(photo.createdAt, locale);
  const alt = t("box.photo.altText", locale, { name: boxName, time });
  const caption = t("box.photo.caption", locale, { time });
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onOpen}
        aria-label={t("box.photo.viewFullSize", locale)}
        className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-sage-500)]"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a runtime, R2-backed image via our own serve route, not a build-time/static asset next/image can optimize */}
        <img
          src={src}
          alt={alt}
          decoding="async"
          className={`block h-[170px] w-full object-cover bg-[var(--color-bone-200)] ${photoRadiusClassName}`}
        />
      </button>
      {children}
      {/* Top-right so it never collides with bottom-left StatusPill; pointer-events-none so taps hit the photo button. */}
      <div className="pointer-events-none absolute right-3 top-3 max-w-[calc(100%-1.5rem)] rounded-full bg-[var(--color-bone-50)] px-3 py-1.5 shadow-sm">
        <span className="block truncate text-xs font-medium text-[var(--color-ink-500)]">{caption}</span>
      </div>
      <PhotoViewer src={src} alt={alt} caption={caption} open={open} onClose={onClose} locale={locale} />
    </div>
  );
}

function formatSponsorNames(names: string[], locale: Locale): React.ReactNode {
  if (names.length === 1) return <strong className="font-semibold">{names[0]}</strong>;
  if (names.length === 2) {
    return (
      <>
        <strong className="font-semibold">{names[0]}</strong> {t("box.sponsor.and", locale)}{" "}
        <strong className="font-semibold">{names[1]}</strong>
      </>
    );
  }
  return (
    <>
      <strong className="font-semibold">{names[0]}</strong>, <strong className="font-semibold">{names[1]}</strong>{" "}
      {t("box.sponsor.moreCount", locale, { count: String(names.length - 2) })}
    </>
  );
}

export default function BoxCardBody({
  box,
  layout = "default",
  expanded = false,
  onRequestExpand,
  detailSectionId,
  onCheckinSuccess,
  showHistoryLink = true,
  className = "",
  photoRadiusClassName = "",
  actions,
  nameId,
  walk,
}: BoxCardBodyProps) {
  const { locale } = useLocale();
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [photoViewerOpen, setPhotoViewerOpen] = useState(false);
  const walkLocationHintId = useId();
  const hasSponsors = box.box.adopters.length > 0;
  const mostNeededChips = box.box.mostNeeded
    ? box.box.mostNeeded
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  // Admin-typed `mostNeeded` takes precedence; visitor-sourced needs only show when it is empty.
  const neededFromVisitors = mostNeededChips.length === 0 ? (box.box.neededFromVisitors ?? []) : [];

  const nameBlock = (
    <div className="flex flex-col">
      {actions && <div className="mb-3 flex items-center gap-4">{actions}</div>}
      <h2
        id={nameId}
        className="text-xl font-normal leading-tight text-[var(--color-ink-900)]"
        style={{ fontFamily: "var(--font-display)" }}
      >
        {box.name}
      </h2>
      <CategoryLabel category={box.category} label={t("category.full.blessing_box", locale)} className="mt-1 text-sm" />
    </div>
  );

  // Address doubles as the directions trigger (no separate Walk/Bus/Drive row).
  // Both variants prefix `aria-label` with the visible address for WCAG 2.5.3.
  const addressBlock = (
    <div className="-mt-2 flex flex-col items-start">
      {walk ? (
        <button
          type="button"
          onClick={() => walk.onWalk(box)}
          aria-describedby={walk.showLocationHint ? walkLocationHintId : undefined}
          aria-label={`${box.address} — ${t("directions.walkAriaLabel", locale, { name: box.name })}`}
          className="relative before:absolute before:inset-x-0 before:-inset-y-0.5 inline-flex min-h-[44px] w-fit items-center text-sm font-medium text-[var(--color-sage-600)] underline underline-offset-2 hover:text-[var(--color-sage-700)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
        >
          {box.address}
        </button>
      ) : (
        <a
          href={googleMapsUrl(box.lat, box.lng)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${box.address} — ${t("directions.boxAriaLabel", locale, { name: box.name })}`}
          className="relative before:absolute before:inset-x-0 before:-inset-y-0.5 inline-flex min-h-[44px] w-fit items-center text-sm font-medium text-[var(--color-sage-600)] underline underline-offset-2 hover:text-[var(--color-sage-700)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
        >
          {box.address}
        </a>
      )}
      {walk && (
        <WalkRouteStatus
          venue={box}
          locale={locale}
          isRouteActive={walk.isActive}
          routeInfo={walk.info}
          walkSteps={walk.steps}
          showLocationHint={walk.showLocationHint}
          locationHintId={walkLocationHintId}
          onClearRoute={walk.onClear}
          activeStepIndex={walk.activeStepIndex}
          onStepChange={walk.onStepChange}
        />
      )}
    </div>
  );

  const needsBlock = (
    <>
      {mostNeededChips.length > 0 && (
        <div>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-400)]">
            {t("box.mostNeeded", locale)}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {mostNeededChips.map((item) => (
              <span
                key={item}
                className="rounded-full bg-[var(--color-bone-100)] px-2.5 py-1 text-sm text-[var(--color-ink-700)]"
              >
                {item}
              </span>
            ))}
          </div>
        </div>
      )}
      {neededFromVisitors.length > 0 && (
        <div>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-400)]">
            {t("box.mostNeeded.fromVisitors", locale)}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {neededFromVisitors.map(({ key, count }) => (
              <span
                key={key}
                className="rounded-full bg-[var(--color-bone-100)] px-2.5 py-1 text-sm text-[var(--color-ink-700)]"
              >
                {t(`box.needs.${key}`, locale)} <span className="text-[var(--color-ink-400)]">· {count}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </>
  );

  const hostNoteBlock = box.box.hostNote && <p className="text-sm text-[var(--color-ink-500)]">{box.box.hostNote}</p>;

  const checkinBlock = (
    <BoxCheckinPanel
      boxId={box.id}
      onCheckinSuccess={(result) => onCheckinSuccess?.(result)}
      latestPhotoId={box.box.latestPhoto?.id ?? null}
    />
  );

  const sponsorBlock = (
    <>
      <div
        data-tour="box-adopt"
        className={`-mx-4 px-4 py-2.5 text-sm ${
          hasSponsors
            ? "bg-[var(--color-sage-50)] text-[var(--color-sage-700)]"
            : "bg-[var(--color-clay-100)] text-[var(--color-clay-700)]"
        }`}
      >
        <p>
          {hasSponsors ? (
            <>
              {t("box.sponsor.sponsoredByPrefix", locale)}
              {formatSponsorNames(box.box.adopters, locale)}
            </>
          ) : (
            t("box.sponsor.needsSponsor", locale)
          )}
        </p>
        <p className="mt-0.5 text-xs">
          {t("box.sponsor.wantToHelp", locale)}
          <button
            type="button"
            aria-expanded={adoptOpen}
            onClick={() => setAdoptOpen((open) => !open)}
            className="relative before:absolute before:inset-x-0 before:-inset-y-0.5 inline-flex min-h-[44px] items-center font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          >
            {t("box.adopt.linkLabel", locale)}
          </button>
        </p>
      </div>
      <AdoptBoxForm boxId={box.id} open={adoptOpen} onOpenChange={setAdoptOpen} />
    </>
  );

  const footerBlock = (
    <>
      <div className="h-px bg-[var(--color-bone-200)]" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium">
        {showHistoryLink && (
          <Link
            href={`/box/${encodeURIComponent(box.id)}/history`}
            className="relative before:absolute before:inset-x-0 before:-inset-y-0.5 inline-flex min-h-[44px] items-center text-[var(--color-sage-600)] underline underline-offset-2 hover:text-[var(--color-sage-700)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] rounded"
          >
            {t("box.history.link", locale)}
          </Link>
        )}
        <BoxAlertSignupForm boxId={box.id} />
      </div>
    </>
  );

  const photo = (overlay?: React.ReactNode) =>
    box.box.latestPhoto && (
      <BoxPhotoHero
        photo={box.box.latestPhoto}
        boxName={box.name}
        locale={locale}
        photoRadiusClassName={photoRadiusClassName}
        open={photoViewerOpen}
        onOpen={() => setPhotoViewerOpen(true)}
        onClose={() => setPhotoViewerOpen(false)}
      >
        {overlay}
      </BoxPhotoHero>
    );

  if (layout === "sheet") {
    return (
      <div className={`flex flex-col gap-3 ${className}`}>
        <div className="flex flex-col gap-3 px-4 pb-1">
          {nameBlock}
          <StatusPill box={box} locale={locale} overlay={false} />
          {addressBlock}
          {needsBlock}
          {hostNoteBlock}
          {checkinBlock}
        </div>

        {/* Below the fold: full height so ScrollSheet can measure it; `data-peek-px` sets the collapsed peek. */}
        <div
          id={detailSectionId}
          data-peek-px="96"
          onClick={!expanded ? onRequestExpand : undefined}
          className={"relative flex flex-col gap-3 " + (expanded ? "" : "cursor-pointer")}
        >
          {/* `inert` while collapsed hides half-shown controls from Tab/AT while taps still bubble to expand. */}
          <div className="contents" inert={!expanded}>
            {photo()}
            <div className="flex flex-col gap-3 px-4">
              {sponsorBlock}
              {footerBlock}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {photo(<StatusPill box={box} locale={locale} overlay />) || (
        <div className="px-4 pt-3">
          <StatusPill box={box} locale={locale} overlay={false} />
        </div>
      )}

      <div className="flex flex-col gap-3 px-4 pb-1">
        {sponsorBlock}
        {nameBlock}
        {addressBlock}
        {needsBlock}
        {hostNoteBlock}
        {checkinBlock}
        {footerBlock}
      </div>
    </div>
  );
}
