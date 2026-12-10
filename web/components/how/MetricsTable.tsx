import type { SplitMetrics } from "@/lib/site/data";
import { formatInterval } from "@/lib/site/format";
import { systemName } from "@/lib/site/systems";

/** The report's table metrics (engine/eval/report.py TABLE_METRICS), in its order. */
export const METRIC_COLUMNS = [
  ["ndcg@10", "nDCG@10"],
  ["mrr@10", "MRR@10"],
  ["p@5", "P@5"],
  ["recall@50", "Recall@50"],
  ["judged@10", "Judged@10"],
] as const;

/** One split's metrics: a row per system, each cell the mean with its 95% interval. */
export function MetricsTable({ split }: { split: SplitMetrics }) {
  return (
    <div role="region" aria-label={`Metrics, ${split.split} queries`} tabIndex={0} className="overflow-x-auto">
      <table className="data-table">
        <caption>
          nDCG@10 and four more measures on {split.queries} {split.split} queries. Each cell is the mean, with its
          95% interval in brackets; a dash means the measure has no value.
        </caption>
        <thead>
          <tr>
            <th scope="col">System</th>
            {METRIC_COLUMNS.map(([key, label]) => (
              <th scope="col" key={key}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {split.systems.map((s) => (
            <tr key={s.system}>
              <th scope="row">{systemName(s.system)}</th>
              {METRIC_COLUMNS.map(([key]) => {
                const v = s.metrics[key];
                return <td key={key}>{v ? formatInterval(v) : "—"}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
