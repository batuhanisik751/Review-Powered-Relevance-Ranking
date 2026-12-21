"use client";

import { useState } from "react";

import { TablerIcon, type TablerName } from "@/components/icons/TablerIcon";
import {
  LIST_NAMES,
  MAX_SAVED,
  type PlaceCard,
  removePlace,
  type SavedList,
  type SavedPlace,
  type SaveOutcome,
  savePlace,
} from "@/lib/site/saved";
import { useSaved } from "@/lib/site/use-saved";

const LISTS: { list: SavedList; icon: TablerName }[] = [
  { list: "want", icon: "bookmark" },
  { list: "been", icon: "check" },
];

export const PROBLEMS: Record<Exclude<SaveOutcome, "saved">, string> = {
  off: "This browser isn't keeping data for sites, so it wasn't saved.",
  full: `Your lists hold ${MAX_SAVED} places, the most they can. Remove one first.`,
};

type ViewProps = {
  name: string;
  // The list the place is in; undefined until scripts run and the page knows. Until then the
  // buttons keep their space, unseen, since pressing one would do nothing.
  list: SavedList | null | undefined;
  problem: Exclude<SaveOutcome, "saved"> | null;
  onPress: (list: SavedList) => void;
};

/** The two buttons, to sit in a row with others, and what went wrong if a save did. Each button's
 *  name for screen readers ends with the place's, since every result has the same two. */
export function SaveButtonsView({ name, list, problem, onPress }: ViewProps) {
  return (
    <>
      {LISTS.map(({ list: l, icon }) => (
        <button
          key={l}
          type="button"
          aria-pressed={list === undefined ? undefined : list === l}
          aria-label={`${LIST_NAMES[l]}: ${name}`}
          onClick={() => onPress(l)}
          className={`js-only ${list === undefined ? "invisible " : ""}inline-flex items-center gap-1 rounded border border-field px-2 py-0.5 text-xs text-ink hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-page`}
        >
          <TablerIcon name={icon} size={14} />
          {LIST_NAMES[l]}
        </button>
      ))}
      <p role="status" className={problem ? "basis-full text-xs" : "sr-only"}>
        {problem && PROBLEMS[problem]}
      </p>
    </>
  );
}

/**
 * "Want to try" and "Been" for one place (decision F.26), kept in this browser only. A place is in
 * one list at most: the other button moves it, and the pressed one takes it out. `onLeave` gets
 * the entry as it was when it leaves a list, for the Saved page's Undo.
 */
export function SaveButtons({ place, onLeave }: { place: PlaceCard; onLeave?: (old: SavedPlace) => void }) {
  const saved = useSaved();
  const [problem, setProblem] = useState<ViewProps["problem"]>(null);
  const entry = saved?.find((p) => p.key === place.key);
  const press = (list: SavedList) => {
    const outcome = entry?.list === list ? removePlace(place.key) : savePlace(place, list);
    setProblem(outcome === "saved" ? null : outcome);
    if (outcome === "saved" && entry) onLeave?.(entry);
  };
  return (
    <SaveButtonsView
      name={place.name}
      list={saved ? (entry?.list ?? null) : undefined}
      problem={problem}
      onPress={press}
    />
  );
}
