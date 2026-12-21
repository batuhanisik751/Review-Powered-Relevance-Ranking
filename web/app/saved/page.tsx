import type { Metadata } from "next";

import { SavedLists } from "@/components/saved/SavedLists";

// Served whole from the build or the cache, never by running a function per visit (docs/PLAN.md
// 9.0). The lists are read in the browser, which never sends them (decision F.26).
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "Saved places",
  description: "The places you want to try and have been to, kept in your browser only.",
  robots: { index: false }, // empty to everyone but the browser that holds the lists
};

export default function SavedPage() {
  return (
    <div className="space-y-10 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl leading-tight sm:text-4xl">Saved places</h1>
        <p className="text-muted">
          Kept in this browser, not by bostonbites, so they aren&apos;t on your other devices, and clearing this
          browser&apos;s data erases them.
        </p>
        <noscript>
          <p>Saving places needs JavaScript, which is off in this browser.</p>
        </noscript>
      </div>
      {/* Room for the lists, so the footer starts below them and doesn't jump when they show. */}
      <div className="min-h-[60vh]">
        <SavedLists />
      </div>
    </div>
  );
}
