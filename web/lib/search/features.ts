import attributesJson from "../../../config/attributes.json";

import { clock } from "@/lib/hours";

import { normalize } from "./normalize";

/** The features a place can have, by key, in config/attributes.json's order. */
export const FEATURES: string[] = attributesJson.attributes.map((a) => a.key);

/** The attributes any of which shows that a place has the feature: vegan food is vegetarian too. */
export function provedBy(feature: string): string[] {
  return feature === "vegetarian" ? ["vegetarian", "vegan"] : [feature];
}

/**
 * The features some text names, in the words a search would use for them ("patio", "wi-fi"), as
 * whole words. Descriptions, names and kinds speak of features the data has no tag for, and "Wifi
 * not listed" must not be said of a cafe with "Free wifi connections available" (decision F.28).
 */
export function namedFeatures(texts: string[]): Set<string> {
  const words = texts.map((t) => ` ${normalize(t)} `);
  const named = new Set(
    attributesJson.attributes
      .filter((a) => a.query_words.some((phrase) => words.some((w) => w.includes(` ${phrase} `))))
      .map((a) => a.key),
  );
  return new Set(FEATURES.filter((f) => provedBy(f).some((key) => named.has(key))));
}

/** The attributes a result shows as asked for: in the query's words, or by a filter. */
export function askedAttributes(res: { parsed: { attributes: string[] }; filters?: string[] }): string[] {
  return [...new Set([...res.parsed.attributes, ...(res.filters ?? []).flatMap(provedBy)])];
}

const NAMES = new Map(attributesJson.attributes.map((a) => [a.key, a.missing_words.unlisted]));
const LIST = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/** What the site calls a feature, mid-sentence: "wheelchair access", "vegan options". */
export function featureName(feature: string): string {
  return NAMES.get(feature) ?? feature.replace(/_/g, " ");
}

/** Several of them in one phrase: "takeout, vegan options, and wifi". */
export function featureNames(features: string[]): string {
  return LIST.format(features.map(featureName));
}

/** What the filters on keep, in words: "listed as open at 11:30 PM with vegan options and wifi"; "" with
 *  none on. With the time, not "now": the words are still on the page when the time has passed. */
export function listedAs(features: string[], openAt: number | null): string {
  if (features.length === 0 && openAt === null) return "";
  const open = openAt === null ? "" : ` as open at ${clock(openAt)}`;
  return `listed${open}${features.length > 0 ? ` with ${featureNames(features)}` : ""}`;
}
