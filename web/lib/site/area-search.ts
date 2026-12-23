// A search from a neighborhood's page (decision F.32). Its form sends the words and the page's
// address (/search?q=pizza&in=north-end), and the results page sends the visitor on to the plain
// search "pizza in the North End": one address per search, with the place in words they can change.

import { MAX_Q_CHARS } from "@/lib/api/schemas";
import { CITIES } from "@/lib/search/config";
import { parseQuery } from "@/lib/search/parse";

import { areaBySlug, inSentence } from "./areas";

/** The words to search for. They stay as typed when they name a place of their own, when the area
 *  isn't one of the site's, and when they leave no room for its name. */
export function areaQuery(q: string, slug: string): string {
  const area = areaBySlug(slug);
  const words = q.trim();
  if (!area || !words) return q;
  const parsed = parseQuery(words, CITIES);
  if (parsed.city || parsed.unsupportedPlace) return q;
  const whole = `${words} in ${inSentence(area)}`;
  return Array.from(whole).length <= MAX_Q_CHARS ? whole : q;
}
