// Small formatting helpers the pages share.

import attributesJson from "../../../config/attributes.json";
import sourcesJson from "../../../config/sources.json";

import { featureName, listedAs, namedFeatures } from "@/lib/search/features";
import type { MissingStatus } from "@/lib/search/types";

const NAMES: Record<string, string> = Object.fromEntries(
  sourcesJson.sources.map((s) => [s.id, s.name]),
);

/** A source's display name, as config/sources.json gives it; the id if it isn't listed. */
export function sourceName(id: string): string {
  return NAMES[id] ?? id;
}

const DAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "2026-11-18" -> "Nov 18, 2026". Read and written in UTC, so the day never shifts. */
export function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  return DAY.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))));
}

function sentence(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// An attribute's words when the place has it, as config/attributes.json gives them.
const ATTRIBUTE_WORDS: Record<string, string> = Object.fromEntries(
  attributesJson.attributes.map((a) => {
    const words: Partial<Record<string, string>> = a.words;
    return [a.key, words.true ?? words.yes ?? a.key];
  }),
);

// Each attribute's words by value ("true", "yes", "limited"); values with none aren't shown.
const WORDS_BY_VALUE: Record<string, Partial<Record<string, string>>> = Object.fromEntries(
  attributesJson.attributes.map((a) => [a.key, a.words as Partial<Record<string, string>>]),
);

/** A place's attributes as words: {wifi: true, wheelchair: "limited"} -> ["Wifi", "Limited wheelchair access"]. */
export function placeAttributeLabels(attributes: Record<string, string | boolean>): string[] {
  return Object.entries(attributes)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => WORDS_BY_VALUE[k]?.[String(v)])
    .filter((w): w is string => Boolean(w))
    .map(sentence);
}

/** "outdoor_seating" -> "Outdoor seating", in config/attributes.json's words. */
export function attributeLabel(key: string): string {
  return sentence(ATTRIBUTE_WORDS[key] ?? key.replace(/_/g, " "));
}

/** A feature's name on its filter button: "Wheelchair access", "Vegan options" (decision F.30). */
export function featureLabel(feature: string): string {
  return sentence(featureName(feature));
}

/** What an answer's filters kept: "only places listed with vegan options and wifi"; "" with none on.
 *  An answer from an older deploy, after a rollback, may lack either field. */
export function onlyPlaces({ filters = [], openAt = null }: { filters?: string[]; openAt?: number | null }): string {
  const listed = listedAs(filters, openAt);
  return listed && `only places ${listed}`;
}

// What the site calls each attribute when a place lacks it (decision F.28).
const MISSING_WORDS = new Map(attributesJson.attributes.map((a) => [a.key, a.missing_words]));

/** An asked-for attribute the place doesn't have, in words that keep "no" apart from "not listed":
 *  "No wifi", "Limited wheelchair access", "Wifi not listed". */
export function missingLabel(key: string, status: MissingStatus): string {
  const name = key.replace(/_/g, " ");
  const words = MISSING_WORDS.get(key);
  if (status === "no") return sentence(words?.no ?? `no ${name}`);
  if (status === "limited") return sentence(WORDS_BY_VALUE[key]?.limited ?? `limited ${name}`);
  return sentence(`${words?.unlisted ?? name} not listed`);
}

/** What a place is known not to have, in words: {wifi: false} -> ["No wifi"]. */
export function absentAttributeLabels(attributes: Record<string, string | boolean>): string[] {
  return Object.keys(attributes)
    .filter((k) => attributes[k] === false || attributes[k] === "no")
    .sort((a, b) => a.localeCompare(b))
    .map((k) => missingLabel(k, "no"));
}

/** The features neither the place's data nor the `texts` shown with it speak of, named
 *  mid-sentence, in alphabetical order. */
export function unlistedAttributes(attributes: Record<string, string | boolean>, texts: string[]): string[] {
  const named = namedFeatures(texts);
  if (attributes.vegan === true) named.add("vegetarian");
  return attributesJson.attributes
    .filter((a) => !Object.hasOwn(attributes, a.key) && !named.has(a.key))
    .map((a) => a.missing_words.unlisted)
    .sort((a, b) => a.localeCompare(b));
}

/** "178 places", "1 place". */
export function placeCount(n: number): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "place" : "places"}`;
}

/** The first three distinct categories, readable: "Pizza restaurant, restaurant, pizza". */
export function formatCategories(categories: string[]): string {
  const words = [...new Set(categories.map((c) => c.replace(/_/g, " ").trim()).filter(Boolean))];
  return sentence(words.slice(0, 3).join(", "));
}

/** Under 1 km in metres, rounded to 50 m ("350 m"); otherwise one decimal ("2.4 km"). */
export function formatDistance(km: number): string {
  const m = Math.round((km * 1000) / 50) * 50;
  if (m < 1000) return `${Math.max(m, 50)} m`;
  return `${km.toFixed(1)} km`;
}

const LIST = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/** ["a", "b", "c"] -> "a, b, and c". */
export function formatList(items: string[]): string {
  return LIST.format(items);
}

/** An eval score to 3 places, or "—" when there is none. */
export function formatScore(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? "—" : value.toFixed(3);
}

/** "0.612 (0.540–0.680)": the mean and its 95% interval; the mean alone without one. */
export function formatInterval(m: { mean: number | null; ciLow: number | null; ciHigh: number | null }): string {
  const mean = formatScore(m.mean);
  if (mean === "—" || m.ciLow === null || m.ciHigh === null) return mean;
  return `${mean} (${formatScore(m.ciLow)}–${formatScore(m.ciHigh)})`;
}
