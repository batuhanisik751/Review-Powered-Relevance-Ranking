/**
 * Lowercase, accents removed, & -> and, apostrophes dropped, other punctuation -> space,
 * spaces collapsed. The same as engine.gazetteer.normalize in Python; both are pinned by
 * tests/fixtures/normalize_cases.json.
 */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replaceAll("&", " and ")
    .replace(/['`‘’ʼ]/g, "")
    .replace(/[^\p{L}\p{N}\s]|_/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}
