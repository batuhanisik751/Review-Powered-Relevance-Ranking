"use client";

import { useState } from "react";

import { TablerIcon } from "@/components/icons/TablerIcon";
import { LIST_NAMES, type SavedList } from "@/lib/site/saved";
import { sharedKeys, sharePath } from "@/lib/site/share-list";

/** What became of the link: handed to the device's share sheet, copied, or to be copied by hand. */
export type ShareState = "idle" | "shared" | "copied" | "manual";

/** Hand a link over: the device's share sheet where there is one, else the clipboard, else the
 *  visitor copies it from the page. Closing the share sheet does nothing. */
export async function shareLink(url: string): Promise<ShareState> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: "A list on bostonbites", url });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "idle";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "manual";
  }
}

type ViewProps = {
  listName: string;
  state: ShareState;
  url: string;
  shared: number; // how many places the link holds
  total: number; // how many the list has
  onShare: () => void;
};

export function ShareListView({ listName, state, url, shared, total, onShare }: ViewProps) {
  const seen = shared < total ? `those ${shared} places` : shared === 1 ? "this 1 place" : `these ${shared} places`;
  const who = `Anyone who has it can see ${seen}.`;
  return (
    <div className="space-y-2 text-sm">
      <button
        type="button"
        aria-label={`Share this list: ${listName}`}
        onClick={onShare}
        className="inline-flex items-center gap-1.5 rounded border border-field px-3 py-1 hover:border-accent"
      >
        <TablerIcon name="share" size={16} />
        Share this list
      </button>
      {shared < total && (
        <p className="text-muted">
          A link holds your newest {shared} of these {total} places.
        </p>
      )}
      <p role="status" className={state === "copied" || state === "manual" ? "" : "sr-only"}>
        {state === "copied" && `Link copied. ${who}`}
        {state === "manual" && `Copy this link to share it. ${who}`}
      </p>
      {state === "manual" && (
        <input
          type="text"
          readOnly
          value={url}
          aria-label={`Link to your ${listName} list`}
          onFocus={(e) => e.target.select()}
          className="w-full max-w-xl rounded border border-field bg-panel px-3 py-2 text-ink"
        />
      )}
    </div>
  );
}

/** Shares one of this browser's lists as a link that holds the list itself (decision F.27), so
 *  the site stores nothing. */
export function ShareList({ list, keys }: { list: SavedList; keys: string[] }) {
  const [done, setDone] = useState<{ path: string; url: string; state: ShareState } | null>(null);
  const kept = sharedKeys(keys);
  const path = sharePath(list, kept);
  // The words are about one link: once the list changes, they no longer hold.
  const now = done?.path === path ? done : null;
  const share = async () => {
    const url = location.origin + path;
    setDone({ path, url, state: await shareLink(url) });
  };
  return (
    <ShareListView
      listName={LIST_NAMES[list]}
      state={now?.state ?? "idle"}
      url={now?.url ?? path}
      shared={kept.length}
      total={keys.length}
      onShare={() => void share()}
    />
  );
}
