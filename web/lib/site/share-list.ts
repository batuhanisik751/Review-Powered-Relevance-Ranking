import { isPlaceKey, MAX_KEYS_ASKED } from "@/lib/keys";

import type { SavedList } from "./saved";

// A shared list is a link (decision F.27): /list#want=<key>&<key>... or #been=... The part after
// the # stays in the browser, so the server and its request log never see a list. Only keys are in
// it, never names: the page looks the places up, so a made-up link can't put words on the site.

export const MAX_SHARED = MAX_KEYS_ASKED;
/** Room for the lookup's body, {"keys": [...]}, under the API's 4,096 bytes. */
const MAX_BYTES = 4000;

export type SharedList = { list: SavedList; keys: string[] };

/** Every character but letters, digits, "-", "_" and "." escaped: encodeURIComponent leaves
 *  !'()*~, where chat apps end a link or start formatting. */
function encode(key: string): string {
  return encodeURIComponent(key).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

/** The keys a link can hold: the first MAX_SHARED, fewer if they are very long. */
export function sharedKeys(keys: string[]): string[] {
  const out: string[] = [];
  let bytes = new TextEncoder().encode('{"keys":[]}').length;
  for (const key of keys.slice(0, MAX_SHARED)) {
    bytes += new TextEncoder().encode(`${JSON.stringify(key)},`).length;
    if (bytes > MAX_BYTES) break;
    out.push(key);
  }
  return out;
}

export function sharePath(list: SavedList, keys: string[]): string {
  return `/list#${list}=${keys.map(encode).join("&")}`;
}

/** Whether a # part is meant as a list, rather than a spot in the page such as #main. */
export function isListHash(hash: string): boolean {
  return /^#(want|been)=/.test(hash);
}

/** The list in a link's # part, or null when there is none. Whoever made the link chose what is in
 *  it, so repeats, impossible keys and anything past the limit are dropped. */
export function parseShared(hash: string): SharedList | null {
  const m = /^#(want|been)=(.*)$/.exec(hash);
  if (!m) return null;
  const keys = m[2].split("&").flatMap((part) => {
    try {
      const key = decodeURIComponent(part);
      return isPlaceKey(key) ? [key] : [];
    } catch {
      return []; // not valid URL encoding
    }
  });
  const kept = sharedKeys([...new Set(keys)]);
  return kept.length > 0 ? { list: m[1] as SavedList, keys: kept } : null;
}
