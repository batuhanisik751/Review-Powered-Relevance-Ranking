// Place keys, shared by the API and the site (and safe in the browser: no server imports here).

export const MAX_KEY_CHARS = 200;
/** The most places one POST /places asks for, and so the most a shared list holds. */
export const MAX_KEYS_ASKED = 30;

// C0 and C1 control characters and DEL: never in a key, and Postgres can't store NUL.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// Half of a character's two code units, which no URL can hold (encodeURIComponent throws).
const HALF = /\p{Surrogate}/u;

/** A key as places have them: 1 to MAX_KEY_CHARS whole characters, none of them control characters. */
export function isPlaceKey(key: string): boolean {
  return key.length > 0 && [...key].length <= MAX_KEY_CHARS && !CONTROL.test(key) && !HALF.test(key);
}

/** A place key as a URL path: each part encoded, ":" and "/" kept readable. */
export function encodeKeyPath(key: string): string {
  return key
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/%3A/gi, ":"))
    .join("/");
}
