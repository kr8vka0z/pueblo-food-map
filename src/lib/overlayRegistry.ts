"use client";

/**
 * Shared overlay coordination: open-overlay visibility (for hiding BottomNav),
 * Escape-key stack ordering, and ref-counted body scroll lock (required for
 * iOS Safari). Uses module-level external stores so overlays mounted under
 * MapWrapper and PageNav coordinate without a root Context provider.
 */

import { useEffect, useId, useLayoutEffect, useSyncExternalStore } from "react";

// Set keyed by `useId()` so React Strict Mode double-invokes are idempotent.
const openOverlayIds = new Set<string>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return openOverlayIds.size > 0;
}

// SSR never has an open overlay; returning false matches initial client hydration.
function getServerSnapshot() {
  return false;
}

// Avoid React's SSR `useLayoutEffect` warning during initial HTML render.
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : () => {};

/**
 * Registers this overlay while `isOpen` is true. Uses `useLayoutEffect` so
 * BottomNav hides before paint rather than flickering for one frame.
 */
export function useOverlayRegistration(isOpen: boolean): void {
  const id = useId();
  useIsomorphicLayoutEffect(() => {
    if (!isOpen) return;
    openOverlayIds.add(id);
    notify();
    return () => {
      openOverlayIds.delete(id);
      notify();
    };
  }, [isOpen, id]);
}

/** True while at least one registered overlay is open (BottomNav's hide signal). */
export function useAnyOverlayOpen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// Ordered stack (last element = topmost overlay for Escape handling).
const overlayStack: string[] = [];

/**
 * Registers an overlay in stack order while `isOpen` and returns its id.
 * Use `useOverlayEscape` unless handling capture-phase Escape via `claimEscape`
 * (as ScrollSheet does).
 */
export function useOverlayStackId(isOpen: boolean): string {
  const id = useId();
  useEffect(() => {
    if (!isOpen) return;
    overlayStack.push(id);
    return () => {
      const idx = overlayStack.indexOf(id);
      if (idx !== -1) overlayStack.splice(idx, 1);
    };
  }, [isOpen, id]);
  return id;
}

/**
 * Moves `id` to the top of the stack. Used by the modal guided tour when it
 * opens a venue card mid-tour so Escape still closes the tour instead of the card.
 */
export function raiseOverlay(id: string): void {
  const idx = overlayStack.indexOf(id);
  if (idx === -1 || idx === overlayStack.length - 1) return;
  overlayStack.splice(idx, 1);
  overlayStack.push(id);
}

/** True while `id` is the topmost overlay on the stack. */
export function isTopmostOverlay(id: string): boolean {
  return overlayStack.length > 0 && overlayStack[overlayStack.length - 1] === id;
}

// Tracks claimed Escape events across capture/bubble listeners: browsers run a
// microtask checkpoint between listeners on the same keydown, so closing a
// capture-phase overlay can pop it off `overlayStack` before a bubble-phase
// listener below runs. Claiming the Event object once prevents double-close.
const claimedEscapes = new WeakSet<Event>();

/**
 * Claims `event` for `id` if `id` is topmost and `event` is unclaimed.
 * Callers that lose the claim must not inspect `defaultPrevented` (another
 * listener may have called `preventDefault()` while not topmost).
 */
export function claimEscape(id: string, event: Event): boolean {
  if (claimedEscapes.has(event)) return false;
  if (!isTopmostOverlay(id)) return false;
  claimedEscapes.add(event);
  return true;
}

/**
 * Invokes `onEscape` on Escape keydown only while this overlay is topmost.
 * Pass a stable `useCallback` to avoid re-binding the document listener.
 */
export function useOverlayEscape(isOpen: boolean, onEscape: (event: KeyboardEvent) => void): void {
  const id = useOverlayStackId(isOpen);
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (!claimEscape(id, event)) return;
      onEscape(event);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, id, onEscape]);
}

// Ref-counted so closing one of two stacked overlays preserves the other's scroll lock.
let scrollLockCount = 0;

/** Shared ref-counted `document.body.style.overflow` lock for stacked overlays. */
export function useScrollLock(isLocked: boolean): void {
  useEffect(() => {
    if (!isLocked) return;
    scrollLockCount++;
    document.body.style.overflow = "hidden";
    return () => {
      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) document.body.style.overflow = "";
    };
  }, [isLocked]);
}
