"use client";

/**
 * Floating desktop right-hand panel shell (venue card, Saved list, or Menu).
 * Non-modal (`aria-modal="false"`, no Tab trap or outside-click dismiss); registers on the
 * Escape stack (`useOverlayEscape`) rather than `useOverlayRegistration` so BottomNav stays visible.
 *
 * Focus-return capture effect must stay declared BEFORE focus-to-heading so switching views inside
 * the panel does not overwrite `triggerRef` with an internal row.
 */

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { isNativeDialogOpen } from "@/lib/dialogGuard";
import { useOverlayEscape } from "@/lib/overlayRegistry";

interface DesktopSidePanelProps {
  open: boolean;
  onClose: () => void;
  /** id of the current view's focusable heading — focused on mount and view change. */
  headingId: string;
  children: (close: () => void) => ReactNode;
  /** Blocks pointer and screen-reader activation during the guided tour. */
  inert?: boolean;
}

export const DESKTOP_PANEL_WIDTH_PX = 380;
export const DESKTOP_PANEL_INSET_PX = 12;
export const DESKTOP_PANEL_RIGHT_CLEARANCE_PX = DESKTOP_PANEL_WIDTH_PX + DESKTOP_PANEL_INSET_PX + 12;

export default function DesktopSidePanel({ open, onClose, headingId, children, inert }: DesktopSidePanelProps) {
  if (!open) return null;
  return (
    <DesktopSidePanelShell onClose={onClose} headingId={headingId} inert={inert}>
      {children}
    </DesktopSidePanelShell>
  );
}

function DesktopSidePanelShell({
  onClose,
  headingId,
  children,
  inert,
}: Omit<DesktopSidePanelProps, "open">) {
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const handleClose = useCallback(() => {
    onClose();
    const el = triggerRef.current;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }, [onClose]);

  const handleEscape = useCallback(() => {
    // Let a native <dialog> (e.g. PhotoViewer) or focused form input inside the panel own Escape.
    if (isNativeDialogOpen()) return;
    const active = document.activeElement;
    const typing = active instanceof HTMLElement && (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
    if (typing && panelRef.current?.contains(active)) return;
    handleClose();
  }, [handleClose]);
  useOverlayEscape(true, handleEscape);

  // Capture outside opener before focus-to-heading moves focus inside (declaration order matters).
  useEffect(() => {
    const active = document.activeElement;
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      !panelRef.current?.contains(active)
    ) {
      triggerRef.current = active;
    }
  }, [headingId]);

  useEffect(() => {
    const heading = document.getElementById(headingId);
    if (heading?.isConnected) heading.focus();
  }, [headingId]);

  return (
    <div
      ref={panelRef}
      data-testid="desktop-side-panel"
      inert={inert || undefined}
      className={
        "absolute z-[900] flex flex-col " +
        "bg-[var(--color-bone-50)] " +
        "rounded-[var(--radius-lg)] " +
        "border border-[var(--color-bone-200)] " +
        "elevation-2 " +
        "overflow-hidden"
      }
      style={{
        top: DESKTOP_PANEL_INSET_PX,
        right: DESKTOP_PANEL_INSET_PX,
        bottom: DESKTOP_PANEL_INSET_PX,
        width: DESKTOP_PANEL_WIDTH_PX,
      }}
    >
      {/* eslint-disable-next-line react-hooks/refs -- handleClose only reads triggerRef when invoked, not during render. */}
      {children(handleClose)}
    </div>
  );
}
