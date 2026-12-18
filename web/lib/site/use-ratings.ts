"use client";

import { useEffect, useState } from "react";

import type { RatingSummary } from "@/lib/api/ratings";

import { fetchRatings } from "./client";

/**
 * The visitors' rating summaries for places a browser listed itself (the "Use my location"
 * results), asked again whenever the list changes. Null until they arrive, or when they can't be
 * read, so the cards show no rating line rather than a wrong one (decision F.25).
 */
export function useRatings(keys: string[]): Record<string, RatingSummary> | null {
  const list = keys.join("\n"); // keys never hold a control character (isPlaceKey)
  const [ratings, setRatings] = useState<{ list: string; got: Record<string, RatingSummary> | null } | null>(null);
  useEffect(() => {
    if (!list) return;
    let current = true;
    void fetchRatings(list.split("\n")).then((got) => {
      if (current) setRatings({ list, got });
    });
    return () => {
      current = false;
    };
  }, [list]);
  return ratings && ratings.list === list ? ratings.got : null;
}
