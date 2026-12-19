/** Shared canonical site constants and Next.js metadata helpers. */

import type { Metadata, Viewport } from "next";
import { t, type Locale } from "@/lib/i18n";

export const SITE_URL = "https://pueblofoodmap.com";
export const SITE_NAME = "Pueblo Food Map";
// Public contact address (forwards to the site owner; no personal name on the site).
// Shown on /about and in the Organization JSON-LD.
export const SITE_CONTACT_EMAIL = "hello@pueblofoodmap.com";
export const OG_IMAGE = {
  url: `${SITE_URL}/og-image.png`,
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "Pueblo Food Map: find food pantries, gardens, grocery & meal sites in Pueblo County, Colorado",
} as const;

const OG_LOCALE: Record<Locale, string> = { en: "en_US", es: "es_US" };

function rootMetadata(locale: Locale): Metadata {
  const title = t("meta.home.title", locale);
  const description = t("meta.home.description", locale);
  return {
    metadataBase: new URL(SITE_URL),
    title: {
      default: title,
      template: "%s · Pueblo Food Map",
    },
    description,
    // No root canonical: Next.js inherits it to child routes, which would mark subpages as canonical "/".
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title,
      description,
      url: locale === "es" ? `${SITE_URL}/es` : SITE_URL,
      locale: OG_LOCALE[locale],
      alternateLocale: [OG_LOCALE[locale === "es" ? "en" : "es"]],
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }],
    },
  };
}

/** Reused by `src/app/(site)/layout.tsx` and `src/app/global-not-found.tsx` (which bypasses layout metadata). */
export const ROOT_METADATA: Metadata = rootMetadata("en");

/** Reused by `src/app/(site)/layout.tsx` and `src/app/global-not-found.tsx`. */
export const ROOT_VIEWPORT: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#FBFAF6",
};

/** Metadata export for `src/app/es/layout.tsx`. */
export const ES_ROOT_METADATA: Metadata = rootMetadata("es");

/** Matches `rootMetadata`'s `title.template` (`"%s · Pueblo Food Map"`) for client-side title updates. */
export function pageDocumentTitle(shortTitle: string): string {
  return `${shortTitle} · ${SITE_NAME}`;
}

function counterpartPath(path: string, locale: Locale): { en: string; es: string } {
  if (locale === "es") {
    const en = path === "/es" ? "" : path.replace(/^\/es/, "");
    return { en, es: path };
  }
  const es = path === "/" ? "/es" : `/es${path}`;
  return { en: path, es };
}

/**
 * Builds complete per-page metadata so child `openGraph`/`twitter` objects never drop the
 * inherited OG image (Next.js shallow-merges metadata). Pass `mirrored: true` to emit EN/ES hreflang.
 */
export function buildPageMetadata(opts: {
  title: string;
  description: string;
  path: string;
  locale?: Locale;
  mirrored?: boolean;
  /** Skip the layout's `"%s · Pueblo Food Map"` template (used by homepage). */
  absoluteTitle?: boolean;
  /** Share-preview image (absolute URL); defaults to `OG_IMAGE`. */
  image?: { url: string; width: number; height: number; alt: string };
}): Metadata {
  const locale = opts.locale ?? "en";
  const image = opts.image ?? OG_IMAGE;
  const mirrored = opts.mirrored ?? false;
  const url = `${SITE_URL}${opts.path}`;
  const ogLocale = OG_LOCALE[locale];
  const ogAlternateLocale = locale === "es" ? OG_LOCALE.en : OG_LOCALE.es;

  const alternates: Metadata["alternates"] = { canonical: url };
  if (mirrored) {
    const { en, es } = counterpartPath(opts.path, locale);
    alternates.languages = {
      en: `${SITE_URL}${en}`,
      es: `${SITE_URL}${es}`,
      "x-default": `${SITE_URL}${en}`,
    };
  }

  return {
    title: opts.absoluteTitle ? { absolute: opts.title } : opts.title,
    description: opts.description,
    alternates,
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: opts.title,
      description: opts.description,
      url,
      locale: ogLocale,
      alternateLocale: [ogAlternateLocale],
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title: opts.title,
      description: opts.description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}

/** Admin tab metadata without a canonical link (robots disallows `/admin/`). */
export function adminPageMetadata(title: string, path: string): Metadata {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- canonical dropped on purpose for admin routes
  const { alternates, ...meta } = buildPageMetadata({
    title: `${title} · PFM Admin`,
    description: "Pueblo Food Map admin.",
    path,
    absoluteTitle: true,
  });
  return meta;
}
