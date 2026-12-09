import sourcesJson from "../../../config/sources.json";

import type { Attribution } from "./types";

// Credit for a text from a source that requires it (config/sources.json).

const WIKIVOYAGE_ARTICLE = "https://en.wikivoyage.org/wiki/";

function articleUrl(title: string): string {
  // As engine/sources/wikivoyage.py article_url: quote(title with _, safe="/(),-").
  const quoted = encodeURIComponent(title.replaceAll(" ", "_"))
    .replace(/%2F/g, "/")
    .replace(/%2C/g, ",")
    .replace(/[!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return WIKIVOYAGE_ARTICLE + quoted;
}

export function attributionFor(sourceId: string | null, sourceRef: string | null): Attribution | null {
  if (!sourceId) return null;
  const source = sourcesJson.sources.find((s) => s.id === sourceId);
  if (!source) return null;
  if (sourceId === "wikivoyage" && sourceRef) {
    const url = articleUrl(sourceRef.split("#")[0]);
    return { sourceId, url, license: source.license, licenseUrl: source.url };
  }
  return { sourceId, url: source.url, license: source.license, licenseUrl: source.url };
}
