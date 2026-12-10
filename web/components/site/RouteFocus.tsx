"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

let lastRoute: string | null = null;

/**
 * Whether the page shown is the one the document loaded (no in-app navigation since).
 * It asks the browser's navigation timing entry rather than this component's first
 * render: RouteFocus reads the URL, so it renders only after hydration, and on a slow
 * device its code can load after the visitor has already searched.
 */
function onLoadedPage(): boolean {
  const entry = performance.getEntriesByType("navigation")[0];
  if (!entry) return true; // can't tell, so leave focus where the browser put it
  const noHash = (url: string) => url.split("#")[0];
  return noHash(entry.name) === noHash(window.location.href);
}

/**
 * After an in-app navigation (a search, a page of results, a place), focus moves to the
 * main content, the skip link's target, so the next Tab starts at the top of the new page.
 * Next keeps the page left behind in the document, hidden, and focus would otherwise stay
 * inside it: the next Tab jumped to the footer. Next's route announcer still reads out
 * the new page's title. Nothing happens on the page the document loaded on, where the
 * browser starts at the top anyway.
 */
export function RouteFocus() {
  const route = `${usePathname()}?${useSearchParams().toString()}`;
  useEffect(() => {
    if (route === lastRoute) return;
    const first = lastRoute === null;
    lastRoute = route;
    if (first && onLoadedPage()) return;
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [route]);
  return null;
}
