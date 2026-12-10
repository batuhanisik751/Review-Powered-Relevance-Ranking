import { encodeKeyPath } from "@/lib/api/place";

/** The site's page for a place key, encoded as the API encodes keys. */
export function sitePlacePath(key: string): string {
  return "/place/" + encodeKeyPath(key);
}

const ESCAPE = /%[0-9a-f]{2}/i;

/**
 * The key a /place/... page was asked for, from its path segments. Each segment is
 * decoded if it holds an escape, so it works whether or not the framework decoded it
 * first; a "%" that isn't an escape stays as it is.
 */
export function keyFromSegments(segments: string[]): string {
  return segments
    .map((s) => {
      if (!ESCAPE.test(s)) return s;
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .join("/");
}
