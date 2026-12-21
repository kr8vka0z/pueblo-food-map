"use client";

/**
 * Full-screen photo lightbox built on native `<dialog>` + `showModal()`.
 * Underlying card shells (`BottomSheet`, `DesktopVenueWindow`) check
 * `isNativeDialogOpen()` so Escape closes only this lightbox.
 */

import { useEffect, useRef } from "react";
import { t, type Locale } from "@/lib/i18n";
import { useOverlayRegistration } from "@/lib/overlayRegistry";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";

export interface PhotoViewerProps {
  src: string;
  /** Accessible alt text and `<dialog>` aria-label. */
  alt: string;
  caption?: string;
  open: boolean;
  onClose: () => void;
  locale: Locale;
}

export default function PhotoViewer({ src, alt, caption, open, onClose, locale }: PhotoViewerProps) {
  useOverlayRegistration(open);

  const dialogRef = useRef<HTMLDialogElement>(null);
  // Explicit focus restore because jsdom's `<dialog>` polyfill doesn't manage focus.
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  // Latest-ref keeps the `close` listener mounted once across inline `onClose`
  // identity changes; otherwise tearing down the listener on close would miss
  // the synchronous native `close` event fired by `dialog.close()`.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      previouslyFocusedRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Single handler for all close paths (× button, backdrop click, Escape, back gesture).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    function handleClose() {
      onCloseRef.current();
      previouslyFocusedRef.current?.focus();
    }
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={alt}
      className="m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-transparent p-0 backdrop:bg-transparent"
    >
      {/* Mounted only while open so jsdom (which lacks the UA `<dialog>` hidden rule) hides closed content too. */}
      {open && (
        <div
          className="flex h-full w-full flex-col items-center justify-center gap-3 p-4"
          style={{ backgroundColor: "rgba(0,0,0,0.92)" }}
          onClick={onClose}
        >
          <button
            type="button"
            onClick={onClose}
            aria-label={t("detail.close", locale)}
            className={`absolute right-4 top-4 flex h-12 w-12 items-center justify-center rounded-full bg-[rgba(255,255,255,0.12)] text-2xl leading-none text-[var(--color-bone-50)] hover:bg-[rgba(255,255,255,0.2)] ${PRESS_FEEDBACK} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-bone-50)] focus-visible:ring-offset-2 focus-visible:ring-offset-black`}
          >
            ×
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element -- runtime, arbitrary source; not a build-time asset next/image can optimize */}
          <img
            src={src}
            alt={alt}
            decoding="async"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[calc(100dvh-6rem)] max-w-full object-contain"
          />
          {caption && (
            <p className="max-w-full px-4 text-center text-sm text-[var(--color-bone-100)]">{caption}</p>
          )}
        </div>
      )}
    </dialog>
  );
}
