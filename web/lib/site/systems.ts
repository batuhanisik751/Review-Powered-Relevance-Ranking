/** Plain names for the eval's systems (engine/eval/systems.py ids; README "Evaluation"). */
const NAMES: Partial<Record<string, string>> = {
  hybrid: "bostonbites",
  lexical: "Keyword matches only",
  dense: "Embedding matches only",
  legacy_minilm_location: "2025 course system",
  legacy_tfidf: "2025 course TF-IDF ranker",
};

/** The site's own system: keyword and embedding matches, re-ranked. */
export const SITE_SYSTEM = "hybrid";

export function systemName(id: string): string {
  return NAMES[id] ?? id;
}
