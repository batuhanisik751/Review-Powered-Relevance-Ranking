// What the e2e seed (tests/fixtures/e2e_seed.json) holds, for the specs.
export const AWKWARD_NAME = "Petite Étoile Bakery and Café";
/** wikivoyage:Test/Charlestown#Petite Étoile Bakery and Café, each part encoded (lib/site/paths.ts). */
export const AWKWARD_PATH = "/place/wikivoyage:Test/Charlestown%23Petite%20%C3%89toile%20Bakery%20and%20Caf%C3%A9";
/** The same key with the accents decomposed (E + U+0301), as some keyboards and copies send it. */
export const AWKWARD_PATH_NFD = "/place/wikivoyage:Test/Charlestown%23Petite%20E%CC%81toile%20Bakery%20and%20Cafe%CC%81";
/** 25 places match a pizza search one way or another: two pages of 20. */
export const TWO_PAGE_QUERY = "pizza";
export const UNCOVERED_QUERY = "pizza in san francisco";
/** Review Focus 1: a 200-character query with a 60-letter word in it. */
export const LONG_QUERY = `pizza ${"x".repeat(60)} ${"with takeout and a quiet table ".repeat(5)}`.slice(0, 200);
export const CENTER = { latitude: 42.3588336, longitude: -71.0578303 }; // config/cities.json
