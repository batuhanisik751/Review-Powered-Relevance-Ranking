import type { Metadata } from "next";

import { SharedList } from "@/components/saved/SharedList";

// One page for every shared list, served whole from the build or the cache (docs/PLAN.md 9.0): the
// list is in the link's # part, which the browser never sends (decision F.27).
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "A shared list",
  description: "Places to eat and drink around Boston, picked by someone you know.",
  robots: { index: false }, // empty without the list in its link
};

export default function ListPage() {
  return (
    <div className="space-y-8 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl leading-tight sm:text-4xl">A shared list</h1>
        <p className="text-muted">
          Someone picked these places and sent you the link. Save the ones you like: your own lists stay in this browser.
        </p>
        <noscript>
          <p>Opening a shared list needs JavaScript, which is off in this browser.</p>
        </noscript>
      </div>
      {/* Room for the lists, so the footer starts below them and doesn't jump when they show. */}
      <div className="min-h-[60vh]">
        <SharedList />
      </div>
    </div>
  );
}
