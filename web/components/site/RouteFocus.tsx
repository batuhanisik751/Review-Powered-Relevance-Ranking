"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * After an in-app navigation (a search, a page of results, a place), focus moves to the
 * main content, the skip link's target, so the next Tab starts at the top of the new page.
 * Next keeps the page left behind in the document, hidden, and focus would otherwise stay
 * inside it: the next Tab jumped to the footer. Next's route announcer still reads out
 * the new page's title. Nothing happens on the first load, where the browser starts at
 * the top anyway.
 */
export function RouteFocus() {
  const route = `${usePathname()}?${useSearchParams().toString()}`;
  const last = useRef(route);
  useEffect(() => {
    if (last.current === route) return;
    last.current = route;
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [route]);
  return null;
}
