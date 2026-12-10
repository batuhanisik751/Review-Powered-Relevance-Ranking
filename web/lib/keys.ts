// Place keys in URL paths, shared by the API and the site (and safe in the browser: no
// server imports here).

/** A place key as a URL path: each part encoded, ":" and "/" kept readable. */
export function encodeKeyPath(key: string): string {
  return key
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/%3A/gi, ":"))
    .join("/");
}
