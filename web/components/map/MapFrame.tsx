import type { ReactNode } from "react";

/** The box a map draws in: a labelled region, with words for when the map can't load. */
export function MapFrame({ label, failed = false, children }: { label: string; failed?: boolean; children?: ReactNode }) {
  return (
    <div role="region" aria-label={label} className="relative h-full overflow-hidden rounded border border-rule bg-panel">
      {failed ? (
        <p className="p-4 text-sm text-muted">Map unavailable. The same places are in the list.</p>
      ) : (
        <>
          <p className="sr-only">The same places are in the list.</p>
          {children}
        </>
      )}
    </div>
  );
}
