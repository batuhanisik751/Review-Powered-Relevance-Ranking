"use client";

import { useEffect, useRef, useState } from "react";

import { SiteLink } from "@/components/site/SiteLink";

import { LIST_NAMES, restorePlace, type SavedList, type SavedPlace, type Slot, slotsFor } from "@/lib/site/saved";
import { useSaved } from "@/lib/site/use-saved";

import { PlaceRow } from "./PlaceRow";
import { PROBLEMS, SaveButtons } from "./SaveButtons";
import { ShareList } from "./ShareList";

const LISTS: SavedList[] = ["want", "been"];

/** Marks a spot, for moving focus to its Undo button and back to its place. */
const slotId = (p: SavedPlace) => `${p.list}:${p.key}`;

type ViewProps = {
  places: SavedPlace[];
  left: SavedPlace[]; // the entries that left a list during this visit, as they were
  problem: string | null;
  onLeave: (old: SavedPlace) => void;
  onUndo: (old: SavedPlace) => void;
};

function LeftNote({ slot, onUndo }: { slot: Slot; onUndo: ViewProps["onUndo"] }) {
  const { place, left } = slot;
  const what = left === "removed" ? `${place.name} was removed` : `${place.name} moved to ${LIST_NAMES[left!]}`;
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-field px-4 py-3 text-sm break-words">
      <span>{what}.</span>
      <button
        type="button"
        onClick={() => onUndo(place)}
        className="rounded border border-field px-2 py-0.5 text-xs hover:border-accent"
      >
        Undo<span className="sr-only">: {what}</span>
      </button>
    </p>
  );
}

/** Both lists. A place that left one keeps its spot as a note with Undo until the page is left, so
 *  nothing jumps under the visitor. */
export function SavedListsView({ places, left, problem, onLeave, onUndo }: ViewProps) {
  if (places.length === 0 && left.length === 0) {
    return (
      <p className="max-w-3xl">
        You haven&apos;t saved any places yet. Press &ldquo;{LIST_NAMES.want}&rdquo; or &ldquo;{LIST_NAMES.been}&rdquo; on
        a search result or a place&apos;s page and it shows up here. <SiteLink href="/">Find a place</SiteLink>
      </p>
    );
  }
  return (
    <div className="space-y-12">
      <p role="status" className={problem ? "text-sm" : "sr-only"}>
        {problem}
      </p>
      {LISTS.map((list) => {
        const slots = slotsFor(places, left, list);
        const keys = slots.filter((s) => !s.left).map((s) => s.place.key);
        const id = `saved-${list}`;
        return (
          <section key={list} aria-labelledby={id} className="space-y-4">
            <h2 id={id} className="text-xl">
              {LIST_NAMES[list]} <span className="text-muted tabular-nums">({keys.length})</span>
            </h2>
            {keys.length > 0 && <ShareList list={list} keys={keys} />}
            {slots.length === 0 ? (
              <p className="text-sm text-muted">Nothing here yet.</p>
            ) : (
              <ul className="space-y-3">
                {slots.map((slot) => (
                  <li key={slot.place.key} data-slot={slotId(slot.place)}>
                    {slot.left ? (
                      <LeftNote slot={slot} onUndo={onUndo} />
                    ) : (
                      <PlaceRow place={slot.place} buttons={<SaveButtons place={slot.place} onLeave={onLeave} />} />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** The lists in this browser (decision F.26). When a place leaves a list, focus goes to its Undo
 *  button, and Undo gives it back to the place, so keyboard users keep their spot. */
export function SavedLists() {
  const places = useSaved();
  const [left, setLeft] = useState<SavedPlace[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const focusSlot = useRef<string | null>(null);
  useEffect(() => {
    if (focusSlot.current === null) return;
    const slot = [...(box.current?.querySelectorAll<HTMLElement>("[data-slot]") ?? [])].find(
      (el) => el.dataset.slot === focusSlot.current,
    );
    focusSlot.current = null;
    slot?.querySelector<HTMLElement>("h3 a, button")?.focus();
  });
  if (places === null) return <p className="js-only text-muted">Loading your lists…</p>;
  const others = (old: SavedPlace) => left.filter((p) => slotId(p) !== slotId(old));
  return (
    <div ref={box}>
      <SavedListsView
        places={places}
        left={left}
        problem={problem}
        onLeave={(old) => {
          focusSlot.current = slotId(old);
          setProblem(null);
          setLeft([...others(old), old]);
        }}
        onUndo={(old) => {
          const outcome = restorePlace(old);
          setProblem(outcome === "saved" ? null : PROBLEMS[outcome]);
          if (outcome !== "saved") return;
          focusSlot.current = slotId(old);
          setLeft(others(old));
        }}
      />
    </div>
  );
}
