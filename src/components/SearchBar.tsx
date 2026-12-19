"use client";

/** Floating map search bar with optional ARIA combobox attrs and in-bar Filters button. */

import { useCallback } from "react";
import { Search } from "lucide-react";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";

function FilterIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M4 6h16M7 12h10M10 18h4" />
    </svg>
  );
}

interface SearchBarProps {
  /** Omit (with `onChange`) for an uncontrolled input (used by `MapScreenStandIn`). */
  value?: string;
  onChange?: (next: string) => void;
  defaultValue?: string;
  onSubmit?: () => void;
  placeholder?: string;
  ariaLabel?: string;

  comboboxEnabled?: boolean;
  comboboxExpanded?: boolean;
  comboboxControls?: string;
  comboboxActiveDescendant?: string;
  onFocus?: (e: React.FocusEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  /** Runs before the internal Enter handler so parent can intercept arrow/Enter/Escape keys. */
  onKeyDownExtra?: (e: React.KeyboardEvent<HTMLInputElement>) => void;

  /** In-bar Filters control; omit `onClick` to render inert (for `MapScreenStandIn`). */
  filtersButton?: {
    count: number;
    onClick?: () => void;
    ariaLabel: string;
  };

  /** Right padding (px) to re-center the bar left of the open desktop side panel. */
  rightInset?: number;
}

export default function SearchBar({
  value,
  onChange,
  defaultValue,
  onSubmit,
  placeholder = "Search places or categories",
  ariaLabel = "Search places or categories",
  comboboxEnabled = false,
  comboboxExpanded = false,
  comboboxControls,
  comboboxActiveDescendant,
  onFocus,
  onBlur,
  onKeyDownExtra,
  filtersButton,
  rightInset = 0,
}: SearchBarProps) {
  const handleKey = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      onKeyDownExtra?.(e);
      if (e.defaultPrevented) return;
      if (e.key === "Enter") {
        e.currentTarget.blur();
        onSubmit?.();
      }
    },
    [onSubmit, onKeyDownExtra],
  );

  const comboboxAttrs = comboboxEnabled
    ? {
        role: "combobox" as const,
        "aria-expanded": comboboxExpanded,
        "aria-controls": comboboxControls,
        "aria-haspopup": "listbox" as const,
        "aria-autocomplete": "list" as const,
        "aria-activedescendant": comboboxActiveDescendant ?? undefined,
        autoComplete: "off",
      }
    : {};

  return (
    <div
      className="absolute top-[max(1rem,env(safe-area-inset-top))] left-0 right-0 flex justify-center transition-[padding] duration-300"
      style={{ zIndex: 1000, pointerEvents: "none", paddingRight: rightInset }}
      aria-hidden={false}
    >
      <div
        className="relative w-full ml-[max(1rem,env(safe-area-inset-left))] mr-[max(1rem,env(safe-area-inset-right))] md:ml-0 md:mr-0 md:w-[520px]"
        style={{ pointerEvents: "auto" }}
      >
        <Search
          size={16}
          className={
            "absolute left-3 top-1/2 -translate-y-1/2 " +
            "text-[var(--color-ink-400)] pointer-events-none " +
            "md:hidden"
          }
          aria-hidden
        />
        <Search
          size={18}
          className={
            "hidden absolute left-3.5 top-1/2 -translate-y-1/2 " +
            "text-[var(--color-ink-400)] pointer-events-none " +
            "md:block"
          }
          aria-hidden
        />

        {filtersButton && (
          <button
            type="button"
            onClick={filtersButton.onClick}
            inert={!filtersButton.onClick || undefined}
            aria-hidden={!filtersButton.onClick || undefined}
            aria-label={filtersButton.ariaLabel}
            data-testid="filters-button"
            className={
              "absolute right-0 top-1/2 -translate-y-1/2 " +
              "flex items-center gap-1.5 h-11 pl-2.5 pr-3.5 " +
              // 2px invisible overlay brings the 44px button up to the 48px touch floor.
              "before:absolute before:-inset-0.5 " +
              PRESS_FEEDBACK + " " +
              "focus-visible:outline-none focus-visible:ring-2 " +
              "focus-visible:ring-[var(--color-sage-500)] " +
              (filtersButton.count > 0
                ? "text-[var(--color-sage-600)]"
                : "text-[var(--color-ink-500)]")
            }
          >
            <span
              aria-hidden
              className="absolute left-0 top-[12px] bottom-[12px] w-px bg-[var(--color-bone-200)]"
            />
            <FilterIcon size={20} />
            {filtersButton.count > 0 && (
              <span
                aria-hidden
                className={
                  "flex items-center justify-center min-w-[19px] h-[19px] px-[5px] rounded-full " +
                  "bg-[var(--color-brand-orange)] text-[var(--color-brand-navy)] " +
                  "text-[11px] font-bold leading-none"
                }
              >
                {filtersButton.count}
              </span>
            )}
          </button>
        )}

        <input
          type="search"
          value={value}
          defaultValue={defaultValue}
          onChange={onChange && ((e) => onChange(e.target.value))}
          onKeyDown={handleKey}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          aria-label={ariaLabel}
          data-testid="search-input"
          enterKeyHint="search"
          {...comboboxAttrs}
          className={
            "w-full h-12 md:h-[52px] " +
            "pl-9 md:pl-10 " +
            // Fixed right padding sized for a 2-digit filter count pill (50px icon/pad + ~28px pill -> 84px) so typed text never reflows.
            (filtersButton ? "pr-[84px] " : "pr-4 ") +
            "text-base md:text-sm text-[var(--color-ink-700)] " +
            "bg-[var(--color-bone-50)] " +
            "border border-[var(--color-bone-300)] " +
            "rounded-[var(--radius-full)] " +
            "placeholder:text-[var(--color-ink-400)] " +
            "transition-[border-color,box-shadow] duration-150 " +
            "focus:outline-none " +
            "focus:border-[var(--color-sage-500)] " +
            "focus:ring-2 focus:ring-[rgba(74,132,102,0.15)] " +
            "elevation-1"
          }
        />
      </div>
    </div>
  );
}
