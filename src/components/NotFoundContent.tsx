"use client";

/**
 * NotFoundContent — visible body of the branded 404 page.
 *
 * Extracted from src/app/(site)/not-found.tsx so the page's text can read the
 * visitor's locale via useLocale() (#289) without forcing not-found.tsx to
 * read a cookie server-side — see that file's header comment for the
 * static-caching rationale (ARCHITECTURE.md "i18n model", #287).
 */

import { useEffect, useRef } from "react";
import Link from "next/link";
import { t } from "@/lib/i18n";
import { useLocale } from "@/lib/LocaleContext";
import { useDocumentTitle } from "@/lib/useDocumentTitle";
import { localizedHref } from "@/lib/localizedHref";
import { pageDocumentTitle } from "@/lib/site";
import { PRESS_FEEDBACK } from "@/lib/interactionStyles";
import { EVENTS, track } from "@/lib/analytics";

export default function NotFoundContent() {
  const { locale, tree } = useLocale();
  const trackedRef = useRef(false);
  // <title> follows locale client-side (#589) — notfound.documentTitle
  // matches not-found.tsx's metadata title exactly ("Page Not Found").
  // skip under /es: es/not-found.tsx (back since #762, for /es/event/[id])
  // sets the Spanish <title> through its own `metadata`, so the client-side
  // title patch must not overwrite it with the English template. (#689
  // PR 2's /es/[...rest] catch-all stays removed: unmatched /es/* still
  // falls through to the EN global-not-found — see es/layout.tsx.)
  useDocumentTitle(pageDocumentTitle(t("notfound.documentTitle", locale)), {
    skip: tree === "es",
  });

  useEffect(() => {
    if (trackedRef.current) return;
    trackedRef.current = true;
    const path = typeof window !== "undefined" ? window.location.pathname : "";
    let referrerDomain: string | undefined;
    try {
      if (typeof document !== "undefined" && document.referrer) {
        referrerDomain = new URL(document.referrer).hostname;
      }
    } catch {
      // Ignore malformed referrer.
    }
    void track(EVENTS.PAGE_NOT_FOUND, {
      path,
      ...(referrerDomain ? { referrer_domain: referrerDomain } : {}),
    });
  }, []);

  return (
    <main className="flex flex-col min-h-screen bg-[var(--color-bone-50)] items-center justify-center p-4 text-center">
      <div className="max-w-md w-full rounded-[var(--radius-lg)] border border-[var(--color-bone-200)] bg-white p-5 shadow-sm">
        <h1
          className="text-3xl font-normal text-balance text-[var(--color-ink-900)] mb-3"
          style={{ fontFamily: "var(--font-display)" }}
        >
          {t("notfound.title", locale)}
        </h1>
        <p className="text-base text-[var(--color-ink-500)] mb-6 leading-relaxed">
          {t("notfound.body", locale)}
        </p>
        <Link
          href={localizedHref("/", tree)}
          className={
            "inline-flex items-center justify-center min-h-12 px-5 rounded-[var(--radius-md)] " +
            "bg-[var(--color-sage-600)] text-white text-sm font-medium " +
            "hover:bg-[var(--color-sage-700)] transition-colors " +
            PRESS_FEEDBACK + " " +
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-sage-500)] focus-visible:ring-offset-2"
          }
        >
          ← {t("notfound.backToMap", locale)}
        </Link>
      </div>
    </main>
  );
}
