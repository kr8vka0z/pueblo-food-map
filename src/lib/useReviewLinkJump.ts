/**
 * useReviewLinkJump — brings a list to the top of the screen and focuses it
 * when its summary box's "Review N ..." link is pressed (#992). Used by the
 * Blessing Boxes list (Places opens its review deck instead, #1004); the hrefs
 * below are the ones the summary boxes pass to their links, so a link and its
 * listener cannot drift apart.
 *
 * WHY a document listener: the link lives outside the list, and pressed while
 * To review is already on it leads to the same address, which changes nothing
 * the list can see. So a press on it (one the link handles itself, hence
 * defaultPrevented) asks for the jump directly. The links pass scroll={false}
 * so the framework's own scroll to the top doesn't undo the jump.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export const PLACES_REVIEW_HREF = "/admin/places?show=review";
export const BOXES_REVIEW_HREF = "/admin/boxes?show=review";

/**
 * `active` is whether the list is in To review now; `getTarget` finds what to
 * focus and scroll to. Returns `noteAddress(nowActive, wasActive)`: the list
 * calls it when the address changes, so arriving in To review by a link also
 * jumps once the list shows.
 */
export function useReviewLinkJump(
  href: string,
  active: boolean,
  getTarget: () => HTMLElement | null | undefined,
): (nowActive: boolean, wasActive: boolean) => void {
  const pending = useRef(false);
  const [tick, setTick] = useState(0);
  const getTargetRef = useRef(getTarget);
  useEffect(() => {
    getTargetRef.current = getTarget;
  });

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (!e.defaultPrevented || !(e.target instanceof Element)) return;
      if (!e.target.closest(`a[href="${href}"]`)) return;
      pending.current = true;
      setTick((n) => n + 1);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [href]);

  useEffect(() => {
    if (!active || !pending.current) return;
    pending.current = false;
    // On a phone the list starts a screen below the summary box. Instant, never animated.
    const target = getTargetRef.current();
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "start" });
  }, [active, tick]);

  return useCallback((nowActive: boolean, wasActive: boolean) => {
    pending.current = nowActive && (pending.current || !wasActive);
  }, []);
}
