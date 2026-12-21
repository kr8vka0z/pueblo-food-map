/**
 * Shared field, label, error, checkbox, and form-button Tailwind classes for admin forms.
 * Card, title, link, tag, and 14px button classes live in `src/lib/adminCardStyles.ts`.
 */

import type { FocusEvent } from "react";
import { buttonClass, focusRingClass } from "@/lib/adminCardStyles";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";

// text-base on mobile prevents iOS Safari auto-zoom (<16px). Pair with `inputBorder()`.
export const inputBase =
  "block w-full min-h-12 rounded-[var(--radius-md)] border px-3 py-2 text-base md:text-sm text-[var(--color-ink-900)] " +
  "bg-white disabled:cursor-not-allowed disabled:bg-[var(--color-bone-100)] placeholder:text-[var(--color-ink-400)] " +
  "focus-visible:outline-none focus-visible:ring-2";
// ink-400 meets 3:1 non-text contrast on white (5.9:1); focus colors live here so error red always wins over sage.
export const inputBorder = (hasError: boolean) =>
  hasError
    ? "border-[var(--color-danger)] focus-visible:border-[var(--color-danger)] focus-visible:ring-[var(--color-danger)]"
    : "border-[var(--color-ink-400)] focus-visible:border-[var(--color-sage-500)] focus-visible:ring-[var(--color-sage-500)]";
export const inputClass = `${inputBase} ${inputBorder(false)}`;

// Hides native webkit clear button in favor of `searchClearButtonClass` (48px tap target).
export const searchInputClass = `${inputClass} pr-12 [&::-webkit-search-cancel-button]:appearance-none`;
export const searchClearButtonClass =
  "absolute right-0 top-0 inline-flex h-12 w-12 touch-manipulation items-center justify-center rounded-[var(--radius-md)] " +
  "text-[var(--color-ink-500)] transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass;
export const errorClass = "mt-1 flex items-start gap-1.5 text-pretty text-xs text-[var(--color-danger)]";
export const labelClass = "block text-sm font-medium text-[var(--color-ink-700)] mb-1";
export const hintClass = "font-normal text-[var(--color-ink-400)]";
export const hintLineClass = "text-xs text-[var(--color-ink-400)]";
export const requiredMarkClass = "text-[var(--color-danger)]";

export const fieldGroupClass = "rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] p-4";

// -mx-2 + px-2 extends the hover tint 8px each side while keeping the checkbox aligned.
export const checkboxRowClass =
  "-mx-2 flex min-h-12 touch-manipulation cursor-pointer items-center gap-2 rounded-[var(--radius-md)] px-2 text-sm text-[var(--color-ink-700)] " +
  "transition-colors duration-150 hover:bg-[var(--color-sage-100)] " +
  PRESS_FEEDBACK;
// size-[20px], not size-5 (--spacing-5 is 24px here); outline instead of ring for native checkbox reliability.
export const checkboxClass =
  "size-[20px] shrink-0 cursor-pointer accent-[var(--color-sage-600)] " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-sage-500)]";

export const ADMIN_PRIMARY_BUTTON = buttonClass("primary", "text-base");
export const ADMIN_SECONDARY_BUTTON = buttonClass("secondary", "text-base");

/** Cancel (1/3) then Save (2/3). Keep Save the form's first submit button. */
export const saveRowClass = "grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2";

/**
 * Sticky bottom save bar when dirty (static on short viewports <=480px).
 * Uses `border-image` with `100vmax` ink overflow to bleed the 1px hairline + white bar to viewport
 * edges without causing horizontal scroll; `save-bar` is a hook for `formWithSidePanelBodyClass`.
 */
export function saveBarClass(dirty: boolean): string {
  return (
    "save-bar -mx-4 border-t px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6 " +
    (dirty
      ? "sticky bottom-0 z-10 border-[var(--color-bone-200)] bg-white [@media(max-height:480px)]:static " +
        "sm:[border-image:linear-gradient(var(--color-bone-200)_1px,white_0)_fill_1/1px_0_0/0_100vmax]"
      : "border-transparent")
  );
}

/** Ensures Tab-focused fields scroll clear of the sticky save bar (WCAG 2.4.11). */
export const formUnderSaveBarClass = "[&_:is(input,select,textarea)]:scroll-mb-28";

/** Scrolls focused tall fields (e.g. textareas) clear of the sticky save bar using `scroll-mb-28`. */
export function revealAboveSaveBar(e: FocusEvent<HTMLFormElement>) {
  // Optional call: jsdom has no scrollIntoView.
  if (e.target.matches("input, select, textarea")) e.target.scrollIntoView?.({ block: "nearest" });
}

/**
 * Uses `aria-disabled` + capture-phase click blocking instead of `disabled` so focus does not
 * drop to `<body>` while a request is in flight.
 */
export function busyButtonProps(busy: boolean) {
  return {
    "aria-disabled": busy || undefined,
    onClickCapture: busy ? stopPress : undefined,
  };
}

function stopPress(e: { preventDefault: () => void; stopPropagation: () => void }) {
  e.preventDefault();
  e.stopPropagation();
}

/** Disables a Cancel `<Link>` while a save is in flight (`next/link` skips nav on `preventDefault`). */
export function cancelLinkProps(busy: boolean) {
  return busy
    ? { "aria-disabled": true, tabIndex: -1, onClick: (e: { preventDefault: () => void }) => e.preventDefault() }
    : {};
}
