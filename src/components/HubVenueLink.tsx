"use client";

/**
 * HubVenueLink — shared client link for SEO category hubs (`HubPages.tsx`) and
 * `/venues` (`VenuesDirectoryContent.tsx`) so clicking a place from any hub or
 * directory emits `hub_venue_clicked` with `{ venueId, hub }` while keeping
 * `HubPages.tsx` a Server Component (#971).
 */

import type { ReactNode } from "react";
import Link from "next/link";
import { EVENTS, track } from "@/lib/analytics";

export type VenueHubName =
  | "food_pantries"
  | "snap_wic_stores"
  | "blessing_boxes"
  | "community_gardens"
  | "venues";

export default function HubVenueLink({
  href,
  venueId,
  hub,
  className,
  children,
}: {
  href: string;
  venueId: string;
  hub: VenueHubName;
  className: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      data-attr="hub-venue-link"
      onClick={() => void track(EVENTS.HUB_VENUE_CLICKED, { venueId, hub })}
      className={className}
    >
      {children}
    </Link>
  );
}
