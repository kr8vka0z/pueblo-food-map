/**
 * Pure helpers for schema.org JSON-LD (venue, breadcrumbs, ItemList, FAQPage,
 * WebSite/Organization `@graph`) and venue path/metadata builders.
 */

import type { Venue } from "@/types/venue";
import { venues } from "@/data/venues";
import { SITE_URL, SITE_NAME, SITE_CONTACT_EMAIL } from "@/lib/site";
import { DISPLAY_DAY_KEYS, slotToIsoTimes } from "@/lib/hours";
import { t, type Locale } from "@/lib/i18n";
import {
  buildVenueMetaDescription,
  buildVenueSummary,
  buildVenueTitle,
  parseVenueCityCore,
  FREE_CATEGORIES,
  PLACEHOLDER_ADDRESS,
} from "@/lib/venueSummary";

// `blessing_box` uses its own JSON-LD builder on `/box/[id]`; kept here for Record exhaustiveness.
const CATEGORY_SCHEMA_TYPE: Record<Venue["category"], string> = {
  pantry: "LocalBusiness",
  grocery: "GroceryStore",
  convenience: "ConvenienceStore",
  farm: "GroceryStore",
  garden: "Place",
  edible_landscape: "Place",
  meal_site: "FoodEstablishment",
  blessing_box: "Place",
};

const SCHEMA_DAY: Record<string, string> = {
  mon: "https://schema.org/Monday",
  tue: "https://schema.org/Tuesday",
  wed: "https://schema.org/Wednesday",
  thu: "https://schema.org/Thursday",
  fri: "https://schema.org/Friday",
  sat: "https://schema.org/Saturday",
  sun: "https://schema.org/Sunday",
};

/**
 * Extracts a 5-digit US zip code. Uses the LAST match so a 5-digit house number
 * (e.g. `"37137 US 50 Bus, Pueblo, CO 81006"`) is not mistaken for the zip.
 */
export function extractPostalCode(address: string): string | undefined {
  const matches = [...address.matchAll(/\b(\d{5})(?:-\d{4})?\b/g)];
  return matches.length > 0 ? matches[matches.length - 1][1] : undefined;
}

// Track shared URLs so program pages (e.g. Pueblo Food Project gardens) aren't
// emitted as `sameAs` across multiple distinct venues.
const URL_COUNTS: Map<string, number> = (() => {
  const counts = new Map<string, number>();
  for (const v of venues) {
    if (v.url) counts.set(v.url, (counts.get(v.url) ?? 0) + 1);
  }
  return counts;
})();

export function extractStreetAddress(address: string): string {
  return address.split(",")[0].trim();
}

export function buildVenueBreadcrumbJsonLd(
  venue: Venue,
  locale: Locale = "en",
): Record<string, unknown> {
  const siteUrl = locale === "es" ? `${SITE_URL}/es` : SITE_URL;
  const crumbs = [
    { name: SITE_NAME, url: siteUrl },
    // Matches the visible breadcrumb key in VenueContent so labels stay aligned.
    { name: t("footer.venues", locale), url: `${siteUrl}/venues` },
    { name: venue.name, url: `${SITE_URL}${venuePath(venue.id, locale)}` },
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };
}

/**
 * Serializes JSON-LD safely for `<script type="application/ld+json">` by
 * escaping `<`, `>`, and `&` so `</script>` cannot break out of the tag.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&]/g, (c) =>
    c === "<" ? "\\u003c" : c === ">" ? "\\u003e" : "\\u0026",
  );
}

export function venuePageMetadataFields(
  venue: Venue,
  locale: Locale = "en",
): { title: string; description: string; path: string } {
  return {
    title: buildVenueTitle(venue, locale),
    description: buildVenueMetaDescription(venue, locale),
    path: venuePath(venue.id, locale),
  };
}

export function getVenueById(id: string): Venue | undefined {
  return venues.find((v) => v.id === id);
}

export function venuePath(id: string, locale: Locale = "en"): string {
  return locale === "es" ? `/es/venue/${id}` : `/venue/${id}`;
}

/**
 * Builds schema.org JSON-LD for a venue. Intentionally omits `inLanguage` (not
 * defined on Place/LocalBusiness types) and `hours_irregular` (schema.org
 * `OpeningHoursSpecification` has no ordinal-monthly form).
 */
export function buildVenueJsonLd(
  venue: Venue,
  locale: Locale = "en",
): Record<string, unknown> {
  const postalCode = extractPostalCode(venue.address);
  const address: Record<string, string> = {
    "@type": "PostalAddress",
    addressRegion: "CO",
    addressCountry: "US",
  };
  if (venue.address !== PLACEHOLDER_ADDRESS) {
    address["streetAddress"] = extractStreetAddress(venue.address);
  }
  // Use core parser so unparseable cities are omitted instead of emitting "Pueblo County".
  const city = parseVenueCityCore(venue.address);
  if (city) {
    address["addressLocality"] = city;
  }
  if (postalCode) {
    address["postalCode"] = postalCode;
  }

  const result: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": CATEGORY_SCHEMA_TYPE[venue.category],
    name: venue.name,
    description: buildVenueSummary(venue, locale).join(" "),
    url: `${SITE_URL}${venuePath(venue.id, locale)}`,
    address,
    geo: {
      "@type": "GeoCoordinates",
      latitude: venue.lat,
      longitude: venue.lng,
    },
  };

  if (venue.phone) {
    result["telephone"] = venue.phone;
  }

  // Only emit `sameAs` when the URL uniquely belongs to this venue (see URL_COUNTS)
  // and isn't a page of Plentiful's closed directory (they all redirect to its app).
  if (venue.url && (URL_COUNTS.get(venue.url) ?? 0) <= 1 && !venue.url.startsWith("https://directory.plentiful.org/")) {
    result["sameAs"] = [venue.url];
  }

  if (FREE_CATEGORIES.has(venue.category)) {
    result["isAccessibleForFree"] = true;
  }

  if (venue.accepts_snap === true) {
    result["paymentAccepted"] = "SNAP/EBT";
  }

  if (venue.hours_weekly) {
    const hoursWeekly = venue.hours_weekly;
    const specs = DISPLAY_DAY_KEYS.flatMap((day) =>
      (hoursWeekly[day] ?? []).flatMap((slot) => {
        const iso = slotToIsoTimes(slot);
        return iso
          ? [
              {
                "@type": "OpeningHoursSpecification",
                dayOfWeek: SCHEMA_DAY[day],
                opens: iso.opens,
                closes: iso.closes,
              },
            ]
          : [];
      }),
    );
    if (specs.length > 0) {
      result["openingHoursSpecification"] = specs;
    }
  }

  return result;
}

export function buildItemListJsonLd<T extends { name: string }>(
  items: T[],
  pathFor: (item: T) => string,
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${SITE_URL}${pathFor(item)}`,
      name: item.name,
    })),
  };
}

export function buildVenueListJsonLd(
  venueList: Venue[],
  locale: Locale = "en",
): Record<string, unknown> {
  return buildItemListJsonLd(venueList, (v) => venuePath(v.id, locale));
}

export function buildFaqJsonLd(
  items: { question: string; answer: string }[],
  locale: Locale = "en",
): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: locale,
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

/** Links the locale-specific `WebSite` node to the single shared `Organization` node via `@graph`. */
export function buildWebSiteJsonLd(locale: Locale = "en"): Record<string, unknown> {
  const siteUrl = locale === "es" ? `${SITE_URL}/es` : SITE_URL;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": locale === "es" ? `${siteUrl}#website` : `${siteUrl}/#website`,
        name: SITE_NAME,
        url: siteUrl,
        description: t("jsonld.website.description", locale),
        inLanguage: locale,
        publisher: { "@id": `${SITE_URL}/#organization` },
        sourceOrganization: {
          "@type": "Organization",
          name: "Pueblo Food Project",
          url: "https://pueblofoodproject.org",
        },
      },
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: SITE_NAME,
        url: SITE_URL,
        email: SITE_CONTACT_EMAIL,
        logo: `${SITE_URL}/icons/icon-512.png`,
        areaServed: {
          "@type": "AdministrativeArea",
          name: "Pueblo County, Colorado",
        },
        sameAs: ["https://github.com/kr8vka0z/pueblo-food-map"],
      },
    ],
  };
}
