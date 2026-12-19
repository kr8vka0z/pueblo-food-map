/**
 * Shared Tailwind class strings for admin pages (separate from `adminVenues.ts`
 * so client components don't bundle the published-venues snapshot). Enforced by
 * `src/__tests__/touchTargets.test.tsx`.
 */

import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { TIME_ZONE } from "@/lib/eventTime";

export const focusRingClass =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2";

export const adminShellWidthClass = "mx-auto w-full max-w-[1440px]";

export const pageBodyClass = `${adminShellWidthClass} flex flex-col gap-5 px-4 py-6 sm:px-6`;
// box-content keeps the 672px cap on content while matching list-page side padding.
export const formPageBodyClass = "flex flex-col gap-5 px-4 py-6 sm:px-6 box-content max-w-2xl";
// Box edit page two-column layout from 1024px: `auto_1fr` prevents a tall side
// column from opening a gap between the form and Danger zone; `border-image-outset:0`
// stops the sticky save bar from painting over the side column.
export const formWithSidePanelBodyClass =
  "grid grid-cols-1 gap-x-6 gap-y-5 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,672px)_minmax(20rem,1fr)] lg:grid-rows-[auto_1fr] " +
  "lg:[&_.save-bar]:[border-image-outset:0]";

export const sectionDividerClass = "border-t border-[var(--color-bone-200)] pt-5";

export const pageTitleClass = "wordmark text-balance text-xl text-[var(--color-ink-900)]";
export const sectionTitleClass = "wordmark text-balance text-lg text-[var(--color-ink-900)]";
export const groupTitleClass = "text-sm font-semibold text-[var(--color-ink-700)]";
export const adminNameClass = "wordmark text-balance text-2xl text-[var(--color-ink-900)]";
export const cardNameClass = "text-balance text-base font-semibold text-[var(--color-ink-700)]";

export const cardClass =
  "elevation-1 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white p-4 sm:p-5";

export const cardSlimClass =
  "elevation-1 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white px-4 py-3";

export const foldSummaryClass =
  "-mx-2 flex min-h-12 touch-manipulation cursor-pointer list-none items-center justify-between gap-2 " +
  "rounded-[var(--radius-sm)] px-2 text-sm font-medium text-balance text-[var(--color-ink-700)] " +
  `transition-colors duration-150 hover:bg-[var(--color-sage-100)] ${PRESS_FEEDBACK} ${focusRingClass} ` +
  "[&::-webkit-details-marker]:hidden";

export const tileCardClass =
  "elevation-1 min-w-0 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white p-4";
// Flat tile for use inside a white `cardClass` section (avoids nesting elevated cards).
export const kpiTileClass = "min-w-0 rounded-[var(--radius-lg)] bg-[var(--color-bone-50)] p-4";
export const tileLabelClass = "text-xs font-medium uppercase tracking-wide text-[var(--color-ink-500)]";

export const signInCardClass = "elevation-2 rounded-[var(--radius-lg)] bg-white p-6 sm:p-8";

export const clayNoticeClass =
  "rounded-[var(--radius-lg)] border border-[var(--color-clay-500)] bg-[var(--color-clay-100)] px-4 py-3 text-sm text-[var(--color-clay-700)]";

export const failureBoxClass = "rounded-[var(--radius-md)] border border-[var(--color-danger)] bg-white px-4 py-3";
export const failureLineClass = "text-sm text-[var(--color-danger)]";

export const loadingLineClass = "text-sm text-[var(--color-ink-400)] motion-safe:animate-pulse";

export const emptyStateClass =
  "elevation-1 flex flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white px-4 py-12 " +
  "text-center text-sm text-[var(--color-ink-500)]";

// `relative` traps absolutely positioned sr-only column headings inside the scroll container.
export const tableWrapClass =
  "elevation-1 relative overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white";

export const fieldLabelClass = "text-[11px] font-medium uppercase tracking-wide text-[var(--color-ink-400)]";
export const controlLabelClass = fieldLabelClass + " mb-1 block";

export const tableHeadRowClass = "border-b border-[var(--color-bone-200)] " + fieldLabelClass;
export const tableRowClass = "border-b border-[var(--color-bone-200)] last:border-b-0";
export const tableLinkRowClass =
  tableRowClass + " group cursor-pointer transition-colors duration-150 hover:bg-[var(--color-sage-100)]";
export const tableCellClass = "px-4 py-3";
export const tableHeadCellClass = tableCellClass + " whitespace-nowrap font-medium";

const buttonBase =
  "inline-flex min-h-12 touch-manipulation items-center justify-center rounded-[var(--radius-md)] px-4 py-2 text-center " +
  "transition-colors duration-150 " +
  PRESS_FEEDBACK +
  " disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:cursor-not-allowed ";

const BUTTON_LOOKS = {
  primary: "bg-[var(--color-sage-600)] font-semibold text-[var(--color-bone-50)] hover:bg-[var(--color-sage-700)] " + focusRingClass,
  secondary:
    "border border-[var(--color-ink-400)] bg-white font-medium text-[var(--color-ink-700)] " +
    "hover:bg-[var(--color-sage-100)] " +
    focusRingClass,
  // Kept for the sign-in page only.
  signIn:
    "border border-[var(--color-bone-300)] bg-transparent font-medium text-[var(--color-ink-700)] " +
    "hover:bg-[var(--color-sage-100)] " +
    focusRingClass,
  danger:
    "border border-[var(--color-danger)] bg-transparent font-medium text-[var(--color-danger)] " +
    "hover:bg-[var(--color-danger)] hover:text-[var(--color-bone-50)] " +
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-danger)] focus-visible:ring-offset-2",
};

export function buttonClass(look: keyof typeof BUTTON_LOOKS, size: "text-sm" | "text-base" = "text-sm"): string {
  return buttonBase + size + " " + BUTTON_LOOKS[look];
}

export const primaryButtonClass = buttonClass("primary");
export const secondaryButtonClass = buttonClass("secondary");
export const dangerButtonClass = buttonClass("danger");

export const pickerOptionClass =
  "block w-full min-h-12 touch-manipulation rounded-[var(--radius-md)] border border-[var(--color-ink-400)] bg-white px-4 py-2 text-left text-sm " +
  "text-[var(--color-ink-700)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass;

export const bannerLinkClass =
  "rounded-[var(--radius-sm)] font-medium underline underline-offset-[0.2em] box-decoration-clone " +
  "transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  focusRingClass;

export const linkClass = bannerLinkClass + " text-[var(--color-sage-700)]";

// Keeps short values together when they fit, wrapping inside only when wider than 320px containers.
export const keepTogetherClass = "inline-block max-w-full [overflow-wrap:anywhere]";

export const tapLinkClass = "inline-flex min-h-12 touch-manipulation items-center " + linkClass;

export const iconButtonClass =
  "inline-flex size-12 min-h-12 shrink-0 touch-manipulation items-center justify-center rounded-[var(--radius-md)] " +
  "text-[var(--color-ink-700)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass;

export type TagTone = "calm" | "attention" | "quiet" | "neutral" | "caution" | "danger";

// Full class literals per tone so Tailwind's scanner keeps them.
const TAG_TONES: Record<TagTone, string> = {
  calm: "bg-[var(--color-sage-100)] text-[var(--color-sage-700)]",
  attention: "bg-[var(--color-clay-100)] text-[var(--color-clay-700)]",
  quiet: "bg-[var(--color-bone-100)] text-[var(--color-ink-500)]",
  neutral: "bg-[var(--color-bone-200)] text-[var(--color-ink-700)]",
  caution: "bg-[var(--color-brand-yellow)] text-[var(--color-ink-900)]",
  danger: "bg-[var(--color-clay-100)] text-[var(--color-danger)]",
};

export function tagClass(tone: TagTone): string {
  return (
    "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium " +
    "[text-box:trim-both_cap_alphabetic] " +
    TAG_TONES[tone]
  );
}

const chipBase =
  "inline-flex min-h-12 touch-manipulation items-center rounded-full border px-3.5 text-sm font-medium transition-colors duration-150 " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass +
  " disabled:cursor-not-allowed disabled:opacity-50 ";

export function chipClass(on: boolean): string {
  return (
    chipBase +
    (on
      ? "border-[var(--color-sage-500)] bg-[var(--color-sage-100)] text-[var(--color-sage-700)]"
      : "border-[var(--color-bone-300)] bg-white text-[var(--color-ink-700)] hover:bg-[var(--color-sage-100)]")
  );
}

const SUBMITTED_AT_FORMAT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: TIME_ZONE,
});

/** Pinned to `America/Denver` so Workers SSR (UTC) and Pueblo browsers match on hydration. */
export function formatSubmittedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return SUBMITTED_AT_FORMAT.format(date);
}
