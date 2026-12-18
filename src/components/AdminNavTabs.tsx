"use client";

/**
 * AdminNavTabs — the admin menu's tab row (AdminNav.tsx renders the tabs
 * inside it). Under 640 the row scrolls sideways, so a tab further along
 * (Events, Activity) can start off screen: on load this scrolls the row,
 * never the page, until the current tab (aria-current) is fully in view.
 */

import { useEffect, useRef, type ReactNode } from "react";

// How much of the next tab shows past the current one, so the row reads as scrollable.
const PEEK_PX = 32;

export default function AdminNavTabs({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    const current = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !current) return;
    const over = current.getBoundingClientRect().right - nav.getBoundingClientRect().right;
    // WHY scrollLeft, not scrollIntoView: scrollIntoView also scrolls the page
    // vertically when the header is out of view (a restored scroll on Back).
    if (over > 0) nav.scrollLeft += over + PEEK_PX;
  }, []);
  return (
    <nav ref={ref} aria-label="Admin" className={className}>
      {children}
    </nav>
  );
}
