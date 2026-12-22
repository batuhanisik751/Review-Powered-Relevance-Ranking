import attributesJson from "../../../config/attributes.json";

import { normalize } from "./normalize";

/**
 * The features some text names, in the words a search would use for them ("patio", "wi-fi"), as
 * whole words. Descriptions, names and kinds speak of features the data has no tag for, and "Wifi
 * not listed" must not be said of a cafe with "Free wifi connections available" (decision F.28).
 * Vegan food is vegetarian too.
 */
export function namedFeatures(texts: string[]): Set<string> {
  const words = texts.map((t) => ` ${normalize(t)} `);
  const named = attributesJson.attributes.filter((a) =>
    a.query_words.some((phrase) => words.some((w) => w.includes(` ${phrase} `))),
  );
  const keys = new Set<string>(named.map((a) => a.key));
  if (keys.has("vegan")) keys.add("vegetarian");
  return keys;
}
