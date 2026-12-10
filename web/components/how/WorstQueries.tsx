import type { SplitMetrics } from "@/lib/site/data";
import { formatScore } from "@/lib/site/format";

/** The site's lowest-scoring queries in a split, worst first: where search still fails. */
export function WorstQueries({ split }: { split: SplitMetrics }) {
  const worst = split.worst ?? [];
  if (worst.length === 0) return null;
  return (
    <ol className="list-decimal space-y-1 pl-6">
      {worst.map((w) => (
        <li key={w.queryId}>
          <span className="break-words">“{w.text}”</span>: nDCG@10{" "}
          <span className="font-mono tabular-nums">{formatScore(w.ndcg10)}</span>
        </li>
      ))}
    </ol>
  );
}
