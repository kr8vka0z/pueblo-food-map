"use client";

/**
 * useUnsavedGuard — holds a click on an in-app link while a form has unsaved
 * changes, so the form can ask "Leave without saving?" on the page (#992).
 * Used by the two admin forms (EventForm, AddVenueForm) beside their
 * beforeunload guard, which only covers a reload or closing the tab: the
 * header tabs, Add place and Cancel are client-side links that never fire it.
 *
 *   const guard = useUnsavedGuard(dirty && !busy);
 *   {guard.leaving && <AdminConfirm … cancelLabel="Keep editing" confirmLabel="Leave"
 *     onConfirm={guard.leave} onCancel={guard.keepEditing} />}
 *
 * While `active`, a capture-phase click listener on the document stops a
 * plain left click on a same-origin link that leaves this page, before
 * next/link (or the browser) sees it. Left alone: modified or non-left
 * clicks, links opening elsewhere (target, download), other sites (their own
 * beforeunload asks) and same-page "#…" links (the skip link).
 * keepEditing() closes the question and puts focus back on the link;
 * leave() goes there with the router.
 */

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";

export function useUnsavedGuard(active: boolean): { leaving: boolean; keepEditing: () => void; leave: () => void } {
  const router = useRouter();
  const [href, setHref] = useState<string | null>(null);
  const linkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    if (!active) return;
    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      linkRef.current = link;
      setHref(url.pathname + url.search + url.hash);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [active]);

  return {
    leaving: href !== null,
    keepEditing: () => {
      // flushSync: the form hides its Cancel link while asking, and a hidden
      // link cannot take focus until the closed question has rendered.
      flushSync(() => setHref(null));
      linkRef.current?.focus();
    },
    leave: () => {
      if (href) router.push(href);
    },
  };
}
