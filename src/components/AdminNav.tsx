/**
 * AdminNav — the shared header + nav row every /admin page renders (except
 * /admin/login, which has no session to show). Admin dashboard build:
 * previously each admin page hand-rolled its own `<header>` with a
 * page-specific title and a lone "Back to venue list" link — that meant no
 * page could see any OTHER page's queue counts, and a visitor landing on,
 * say, /admin/box-photos had no way to discover /admin/flags existed short
 * of typing the URL. This component is the single place that renders
 * "Pueblo Food Map Admin" / "Signed in as <email>" / the nav row with
 * pending-count pills, so every page gets the same chrome and the same
 * pill numbers, computed the same way (src/lib/adminNavCounts.ts).
 *
 * Deliberately a plain (non-"use client") component: `active` is supplied
 * by each Server Component page (it already statically knows which tab it
 * is), so no client-side route-matching logic is needed — every Link here
 * is a real navigation, no client JS required for the highlighting itself.
 * The one client piece is AdminNavTabs, which only scrolls the phone's
 * sideways tab row to the current tab.
 *
 * NOT a layout (`src/app/(site)/admin/layout.tsx`): a layout wrapping every
 * /admin/* route would also wrap /admin/login, and any auth/count read
 * inside it would throw AccessDeniedError -> redirect("/admin/login") on
 * the very login page itself, an infinite redirect loop. Each page instead
 * imports this component directly, exactly like every admin page already
 * imported its own bespoke header.
 */

import Link from "next/link";
import type { AdminNavCounts } from "@/lib/adminNavCounts";
import { adminNameClass, adminShellWidthClass, focusRingClass } from "@/lib/adminCardStyles";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import AdminNavTabs from "@/components/AdminNavTabs";

export type AdminActiveTab = "dashboard" | "boxes" | "places" | "events" | "activity";

export interface AdminNavProps {
  email: string;
  active: AdminActiveTab;
  counts: AdminNavCounts;
  /**
   * #679 — true only for the owner (identity.isOwner from getAdminDb()).
   * The Activity item is not rendered at all otherwise, so it never appears
   * in another admin's HTML; the page itself also 404s for them.
   */
  showActivity?: boolean;
}

interface NavItem {
  key: AdminActiveTab;
  label: string;
  href: string;
  /**
   * Which AdminNavCounts field(s) show as a pending-count pill on this
   * link. An array so Blessing Boxes can carry the COMBINED photos+adopters
   * count (#677: their own separate nav items are gone) without widening
   * AdminNavCounts itself — the Dashboard (src/app/(site)/admin/page.tsx) still
   * reads `photos`/`adopters` separately for its own needs-card, so nothing
   * else about that shape changes.
   */
  countKeys?: (keyof AdminNavCounts)[];
}

// Order + labels originally matched the approved mockup's nav row exactly
// (Direction A/B header): "Dashboard · Blessing Boxes · Places · Review
// queue · Data refresh · Photo review · Sponsor requests." (#676: relabeled
// from "Adoption requests" — public-facing copy says "sponsor," never
// "adopt.") #674 folded the "Data refresh" tab into Places — that item and
// its own /admin/flags link are gone, and the pending-proposal count pill
// it used to carry (`proposals`) now shows on Places instead. #675 folds
// "Review queue" into Places the SAME way — that item and its own
// /admin/submissions link are gone (now a redirect), and its own
// pending-count pill (`submissions`) joins `proposals` on the Places link
// instead of getting its own item back. #677 folds "Photo review" and
// "Sponsor requests" into Blessing Boxes the same way — both items and
// their /admin/box-photos, /admin/box-adopters links are gone (now
// redirects), and their combined count pill moves to Blessing Boxes.
const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", href: "/admin" },
  { key: "boxes", label: "Blessing Boxes", href: "/admin/boxes", countKeys: ["photos", "adopters"] },
  { key: "places", label: "Places", href: "/admin/places", countKeys: ["proposals", "submissions"] },
  // #757: special events (one-off, live like boxes — not part of Publish). The pill counts the
  // events the public shared that wait on the Events tab (#992).
  { key: "events", label: "Events", href: "/admin/events", countKeys: ["eventSubmissions"] },
];

// #679 — owner only; appended to NAV_ITEMS only when `showActivity` is true.
const ACTIVITY_ITEM: NavItem = { key: "activity", label: "Activity", href: "/admin/activity" };

// Class order deliberately keeps "text-sm" apart from a contiguous
// "px-3 py-2" pair: src/__tests__/mobile-viewport-and-form-zoom.test.ts
// fingerprints exactly that substring to catch a REAL form field regressing
// to sub-16px text (iOS Safari auto-zooms on focus). This is a nav link, not
// a focusable form field, so the zoom bug doesn't apply here — but the
// substring match doesn't know that, so avoid tripping the false positive
// rather than editing that test.
const navLinkBase =
  "inline-flex min-h-12 touch-manipulation items-center whitespace-nowrap rounded-[var(--radius-md)] text-sm px-3 py-2 font-medium " +
  "transition-colors duration-150 " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass;

const navLinkActive = "bg-[var(--color-sage-600)] text-[var(--color-bone-50)]";
const navLinkInactive = "text-[var(--color-ink-500)] hover:bg-[var(--color-sage-100)]";
// The loading skeleton's tabs: nothing lit, nothing changes under the pointer
// (the design page's admin menu: "nothing lit" while the next page loads).
const navLinkSkeleton = "text-[var(--color-ink-500)]";

const pillClass =
  "ml-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--color-clay-100)] " +
  "px-1.5 text-xs font-bold tabular-nums text-[var(--color-clay-700)]";

// Same filled-orange/navy treatment as the approved mockup's "Add place"
// button — DESIGN.md scopes brand-orange to two PUBLIC map elements, but
// the owner explicitly approved this exact treatment on the mockup for the
// admin's one primary action, so this is a deliberate, owner-approved third
// use, not a drift from the token rule (see DESIGN.md's own updated note).
// WHY no hover change and a sage ring (#926 decisions 1 and 4): orange buttons
// get no hover change, and an orange ring is 2.3:1 on white, under the 3:1 floor.
const addPlaceClass =
  "inline-flex min-h-12 touch-manipulation items-center justify-center rounded-[var(--radius-md)] " +
  "bg-[var(--color-brand-orange)] px-4 text-sm font-bold text-[var(--color-brand-navy)] " +
  PRESS_FEEDBACK +
  " " +
  focusRingClass;

// One flex row that wraps, ordered by width (#992): under 640 the name and
// Add place share the first line, Signed in as the second, the tabs the
// third; from 640 the name and Signed in as share the first line, the tabs
// and Add place the second. DOM order (name, email, tabs, Add place) is the
// Tab order at every width; only `order` moves them.
const headerRowClass = `${adminShellWidthClass} flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3 pt-4 sm:gap-y-4 sm:px-6`;
const nameCellClass = `${adminNameClass} order-1 min-w-0 flex-1`;
const signedInCellClass = "order-3 basis-full text-sm text-[var(--color-ink-500)] sm:order-2 sm:basis-auto";
// From 640 this empty item ends the first line, so the tabs always start the second.
const lineBreakClass = "order-3 hidden basis-full sm:block";
const addPlaceCellClass = "order-2 shrink-0 sm:order-5";
// WHY one sideways-scrolling row under 640 (#992, replacing #926 decision
// 18's wrap): wrapped over two rows the header took 257 of a 740 px phone
// screen. The row runs to both screen edges (-mx-4 with a basis 32 px wider
// than the line) so the next tab is cut at the edge and reads as more to
// scroll; AdminNavTabs scrolls the current tab into view. py-1 keeps the
// focus ring inside the scroll box, which would clip it. From 640 it sits
// beside Add place and still scrolls (min-w-0 lets it shrink in its flex
// cell; px-1 keeps the first tab's ring in view); from 820, where the five
// tabs and Add place fit on one line, it wraps as before (at 700 Activity
// wrapped alone onto a second line). 51.25rem is 820 px, in rem so Tailwind
// sorts it after sm (40rem); a px value was emitted before it and lost.
const navRowClass =
  "order-4 -mx-4 flex min-w-0 basis-[calc(100%+32px)] items-center gap-1 overflow-x-auto px-4 py-1 " +
  "sm:-mx-1 sm:flex-1 sm:basis-0 sm:px-1 " +
  "min-[51.25rem]:mx-0 min-[51.25rem]:flex-wrap min-[51.25rem]:overflow-visible min-[51.25rem]:px-0 min-[51.25rem]:py-0";

const skipLinkClass =
  "sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 " +
  "focus:inline-flex focus:min-h-12 focus:items-center focus:rounded-[var(--radius-md)] " +
  "focus:bg-white focus:px-4 focus:text-sm focus:font-semibold focus:text-[var(--color-sage-700)] " +
  "focus:shadow-md " +
  focusRingClass;

export default function AdminNav({ email, active, counts, showActivity = false }: AdminNavProps) {
  const items = showActivity ? [...NAV_ITEMS, ACTIVITY_ITEM] : NAV_ITEMS;
  return (
    <header className="border-b border-[var(--color-bone-200)] bg-white">
      <a href="#admin-main" className={skipLinkClass}>
        Skip to main content
      </a>
      <div className={headerRowClass}>
        <h1 className={nameCellClass}>Pueblo Food Map Admin</h1>
        <p className={signedInCellClass}>
          Signed in as <span className="font-medium text-[var(--color-sage-700)]">{email}</span>
        </p>
        <span className={lineBreakClass} aria-hidden />
        <AdminNavTabs className={navRowClass}>
          {items.map((item) => {
            const count = (item.countKeys ?? []).reduce((sum, key) => sum + (counts[key] ?? 0), 0);
            const isActive = item.key === active;
            return (
              <Link
                key={item.key}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`${navLinkBase} shrink-0 ${isActive ? navLinkActive : navLinkInactive}`}
              >
                {item.label}
                {count > 0 && <span className={pillClass}>{count}</span>}
              </Link>
            );
          })}
        </AdminNavTabs>
        <Link href="/admin/venues/new" className={`${addPlaceClass} ${addPlaceCellClass}`}>
          Add place
        </Link>
      </div>
    </header>
  );
}

/**
 * Static stand-in for AdminNav, rendered by admin/loading.tsx while the next
 * admin page renders on the server. No layout exists to hoist the real nav
 * into (see the header comment above), so a client navigation would
 * otherwise show a blank page until the whole server render finishes. This
 * reuses the same classes and nav labels so nothing shifts when the real
 * header replaces it. It can't know the email, the pending counts or which
 * tab is active (all come from the page's own session/D1 reads), so those are
 * left out: a same-height empty line stands in for "Signed in as", no pills,
 * no active tab and no Activity item (owner-only, unknowable here).
 */
export function AdminNavSkeleton() {
  return (
    <header className="border-b border-[var(--color-bone-200)] bg-white">
      <div className={headerRowClass}>
        <p className={nameCellClass}>Pueblo Food Map Admin</p>
        <p className={signedInCellClass} aria-hidden>
          &nbsp;
        </p>
        <span className={lineBreakClass} aria-hidden />
        <nav aria-label="Admin" className={navRowClass}>
          {NAV_ITEMS.map((item) => (
            <Link key={item.key} href={item.href} className={`${navLinkBase} shrink-0 ${navLinkSkeleton}`}>
              {item.label}
            </Link>
          ))}
        </nav>
        <Link href="/admin/venues/new" className={`${addPlaceClass} ${addPlaceCellClass}`}>
          Add place
        </Link>
      </div>
    </header>
  );
}
