/**
 * useSwipeCard — the review deck's sideways drag (#1004): the top card
 * follows a finger or a mouse, and on release decides yes, rejects, springs
 * back or is refused. releaseOutcome and releaseSpeed are the pure parts
 * (unit-tested); the hook adds the pointer handlers to spread on the top card.
 *
 * Built for slow phones: sizes are read once at drag start, never in a move
 * handler; moves only write transform and opacity straight to the element
 * (no React render per move); the card's own CSS transition (off while
 * dragging) does the spring back. A vertical move first is a scroll of a tall
 * card (touch-action: pan-y on the card), never a swipe: a drag starts only
 * after 10 px sideways that is more sideways than up or down.
 *
 * The card must hold three stamps marked data-stamp="yes" | "no" | "quiet";
 * their opacity follows the drag (full at the decision distance).
 */

import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

/** What a right swipe may do on this card: decide, or only be refused (its yes must be pressed). */
export type RightSwipe = "decide" | "refuse";
export type SwipeOutcome = "yes" | "reject" | "refused" | "back";

/** A release faster than this (px per ms) and at least FLICK_MIN_PX long decides, however short. */
export const FLICK_SPEED = 0.6;
export const FLICK_MIN_PX = 40;
/** Moves older than this at release count as stopped: drag, pause, lift springs back. */
export const STALE_MS = 80;
const SLOP_PX = 10;
const SPEED_WINDOW_MS = 100;

/**
 * Past a quarter of the card's width, or a flick, decides in its direction;
 * anything else springs back. A right swipe on a card whose yes must be
 * pressed is refused, but only when it would have decided: a small nudge
 * just springs back without a message.
 */
export function releaseOutcome({ dx, speed, width, right }: { dx: number; speed: number; width: number; right: RightSwipe }): SwipeOutcome {
  const far = Math.abs(dx) > width / 4;
  const flick = Math.abs(speed) > FLICK_SPEED && Math.abs(dx) >= FLICK_MIN_PX && speed > 0 === dx > 0;
  if (dx === 0 || !(far || flick)) return "back";
  if (dx < 0) return "reject";
  return right === "refuse" ? "refused" : "yes";
}

/** Speed at release over the last 100 ms of [time, x] samples; 0 when the last move is older than STALE_MS. */
export function releaseSpeed(samples: [number, number][], releasedAt: number): number {
  const last = samples[samples.length - 1];
  if (!last || releasedAt - last[0] > STALE_MS) return 0;
  const first = samples.find((s) => last[0] - s[0] <= SPEED_WINDOW_MS) ?? last;
  const dt = last[0] - first[0];
  return dt > 0 ? (last[1] - first[1]) / dt : 0;
}

interface Drag {
  id: number;
  el: HTMLElement;
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  w: number;
  state: "pending" | "drag" | "scroll";
  samples: [number, number][];
  still: boolean;
  stamps: { yes: HTMLElement | null; no: HTMLElement | null; quiet: HTMLElement | null };
}

interface Options {
  /** False while nothing may be swiped (the reason box is open, no card). */
  enabled: boolean;
  right: RightSwipe;
  /**
   * Called on a decided or refused release. Return true when the card was
   * decided (it is leaving: its inline transform stays for the fly-off),
   * false to spring it back.
   */
  onRelease: (outcome: Exclude<SwipeOutcome, "back">, dy: number) => boolean;
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function paint(d: Drag, right: RightSwipe) {
  const refused = d.dx > 0 && right === "refuse";
  // A refused direction follows at a third of the finger's speed: it gives,
  // but plainly is not going anywhere.
  const x = refused ? d.dx / 3 : d.dx;
  const rot = d.still ? 0 : Math.max(-10, Math.min(10, (x / d.w) * 10));
  d.el.style.transform = `translate3d(${x}px,${d.dy * 0.15}px,0) rotate(${rot}deg)`;
  const p = String(Math.min(1, Math.abs(d.dx) / (d.w / 4)));
  if (d.stamps.yes) d.stamps.yes.style.opacity = d.dx > 0 && !refused ? p : "0";
  if (d.stamps.no) d.stamps.no.style.opacity = d.dx < 0 ? p : "0";
  if (d.stamps.quiet) d.stamps.quiet.style.opacity = refused ? p : "0";
}

function springBack(d: Drag) {
  d.el.style.transition = "";
  d.el.style.transform = "";
  d.el.style.userSelect = "";
  for (const s of Object.values(d.stamps)) {
    if (!s) continue;
    s.style.transition = "";
    s.style.opacity = "";
  }
}

export function useSwipeCard({ enabled, right, onRelease }: Options) {
  const drag = useRef<Drag | null>(null);
  // A drag's release is followed by a click on whatever it started on: that
  // click must not open the details or press a link inside the card.
  const suppressClickUntil = useRef(0);
  const opts = useRef({ right, onRelease });
  useEffect(() => {
    opts.current = { right, onRelease };
  });

  // On window: a mouse let go outside the card must still end the drag.
  useEffect(() => {
    function end(e: globalThis.PointerEvent, cancelled: boolean) {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      if (d.state !== "drag") return;
      suppressClickUntil.current = Date.now() + 600;
      if (cancelled) return springBack(d);
      const outcome = releaseOutcome({ dx: d.dx, speed: releaseSpeed(d.samples, e.timeStamp), width: d.w, right: opts.current.right });
      if (outcome === "back") return springBack(d);
      // Back to the card's own CSS transition, so the fly-off (or the spring
      // back) animates from where the finger left it.
      d.el.style.transition = "";
      d.el.style.userSelect = "";
      if (!opts.current.onRelease(outcome, d.dy)) springBack(d);
    }
    const up = (e: globalThis.PointerEvent) => end(e, false);
    const cancel = (e: globalThis.PointerEvent) => end(e, true);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, []);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      suppressClickUntil.current = 0;
      // A new press replaces a drag whose release was lost.
      if (drag.current?.state === "drag") springBack(drag.current);
      drag.current = null;
      if (!enabled || !e.isPrimary || e.button !== 0) return;
      if ((e.target as Element).closest("textarea, select, input")) return;
      const el = e.currentTarget;
      drag.current = {
        id: e.pointerId,
        el,
        x0: e.clientX,
        y0: e.clientY,
        dx: 0,
        dy: 0,
        // Read once here, never in a move handler.
        w: el.offsetWidth || 1,
        state: "pending",
        samples: [[e.timeStamp, e.clientX]],
        still: false,
        stamps: { yes: null, no: null, quiet: null },
      };
    },
    [enabled],
  );

  const onPointerMove = useCallback((e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (d.state === "pending") {
      if (Math.abs(dx) > SLOP_PX && Math.abs(dx) > Math.abs(dy)) {
        d.state = "drag";
        try {
          d.el.setPointerCapture(e.pointerId);
        } catch {
          // A pointer that already ended cannot be captured; the window listeners still end it.
        }
        window.getSelection?.()?.removeAllRanges();
        d.el.style.transition = "none";
        d.el.style.userSelect = "none";
        d.still = reducedMotion();
        const q = (k: string) => d.el.querySelector<HTMLElement>(`[data-stamp="${k}"]`);
        d.stamps = { yes: q("yes"), no: q("no"), quiet: q("quiet") };
        // The stamps follow the finger exactly; their own fade is for the spring back.
        for (const s of Object.values(d.stamps)) if (s) s.style.transition = "none";
      } else if (Math.abs(dy) > SLOP_PX) {
        // Up or down first: a scroll (touch) or nothing (mouse), and no tap either.
        d.state = "scroll";
        suppressClickUntil.current = Date.now() + 600;
        return;
      } else return;
    }
    if (d.state !== "drag") return;
    d.dx = dx;
    d.dy = dy;
    d.samples.push([e.timeStamp, e.clientX]);
    if (d.samples.length > 6) d.samples.shift();
    paint(d, opts.current.right);
  }, []);

  const onClickCapture = useCallback((e: MouseEvent<HTMLElement>) => {
    if (suppressClickUntil.current > Date.now()) {
      suppressClickUntil.current = 0;
      e.preventDefault();
      e.stopPropagation();
    }
  }, []);

  return { onPointerDown, onPointerMove, onClickCapture };
}
