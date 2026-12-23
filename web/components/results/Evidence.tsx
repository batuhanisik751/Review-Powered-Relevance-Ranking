import { Fragment } from "react";

import type { Attribution, Snippet } from "@/lib/search/types";
import { sourceName } from "@/lib/site/format";
import { highlightSegments } from "@/lib/site/highlight";

function Credit({ a }: { a: Attribution }) {
  return (
    <p className="mt-1 text-xs text-muted">
      From <a href={a.url}>{sourceName(a.sourceId)}</a>, <a href={a.licenseUrl}>{a.license}</a>
    </p>
  );
}

/** The text that matched, with the query's words marked, and credit where a source needs it.
 *  `short` shows a text's first four lines, where its whole is a link away. */
export function Evidence({ snippets, short = false }: { snippets: Snippet[]; short?: boolean }) {
  if (snippets.length === 0) return null;
  return (
    <ul className="space-y-2">
      {snippets.map((s) => (
        <li key={s.chunkId} className="border-l-2 border-field pl-3 text-sm break-words">
          <p className={short ? "line-clamp-4" : undefined}>
            {highlightSegments(s.text, s.highlights).map((seg, i) =>
              seg.marked ? (
                <mark key={i} className="match">
                  {seg.text}
                </mark>
              ) : (
                <Fragment key={i}>{seg.text}</Fragment>
              ),
            )}
          </p>
          {s.attribution && <Credit a={s.attribution} />}
        </li>
      ))}
    </ul>
  );
}
