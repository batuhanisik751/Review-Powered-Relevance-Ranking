import type { Metrics, SplitMetrics } from "@/lib/site/data";
import { formatDay, formatInterval } from "@/lib/site/format";
import { EVAL_DOC_URL } from "@/lib/site/links";
import { SITE_SYSTEM, systemName } from "@/lib/site/systems";

import { IntentChart } from "./IntentChart";
import { MetricsTable } from "./MetricsTable";
import { WorstQueries } from "./WorstQueries";

/** Test results first (run once, the honest number), then dev (used for tuning). */
const SPLIT_ORDER = ["test", "dev"];
const SPLIT_HEADING: Partial<Record<string, string>> = {
  test: "Test queries, run once at the end",
  dev: "Dev queries, used for tuning",
};

function nDCG(split: SplitMetrics, system: string) {
  return split.systems.find((s) => s.system === system)?.metrics["ndcg@10"];
}

/** "On nDCG@10, bostonbites scored 0.612 (95% interval …); the 2025 course system scored …". */
function Comparison({ split }: { split: SplitMetrics }) {
  const site = nDCG(split, SITE_SYSTEM);
  const base = nDCG(split, split.baseline);
  if (!site || !base || site.mean === null || base.mean === null) return null;
  const siteText = formatInterval(site).replace(" (", " (95% interval ");
  return (
    <p className="max-w-3xl">
      On nDCG@10, {systemName(SITE_SYSTEM)} scored {siteText}; the {systemName(split.baseline)} scored{" "}
      {formatInterval(base)}.
    </p>
  );
}

function SplitResults({ split }: { split: SplitMetrics }) {
  const id = `results-${split.split}`;
  return (
    <section aria-labelledby={id} className="space-y-6">
      <div className="space-y-1">
        <h3 id={id} className="text-lg">
          {SPLIT_HEADING[split.split] ?? `${split.split} queries`}
        </h3>
        {split.createdAt && <p className="text-sm text-muted">Run on {formatDay(split.createdAt)}.</p>}
      </div>
      <Comparison split={split} />
      <MetricsTable split={split} />
      {split.byIntent && split.byIntent.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-semibold">By intent</h4>
          <IntentChart split={split} />
        </div>
      )}
      {split.worst && split.worst.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-semibold">Where {systemName(SITE_SYSTEM)} does worst</h4>
          <p className="max-w-3xl">
            The {split.worst.length} {split.split} queries with the lowest nDCG@10 for {systemName(SITE_SYSTEM)}, worst
            first.
          </p>
          <WorstQueries split={split} />
        </div>
      )}
    </section>
  );
}

/** The eval's results from /metrics, or a note while they are pending. */
export function Results({ metrics }: { metrics: Metrics }) {
  if (metrics.status !== "ready") {
    return (
      <p className="max-w-3xl">
        No numbers yet. The evaluation runs once the labeled query set is done.{" "}
        <a href={EVAL_DOC_URL}>The method and its progress</a> are on GitHub.
      </p>
    );
  }
  const names = Object.keys(metrics.splits).sort(
    (a, b) => (SPLIT_ORDER.indexOf(a) + 1 || 99) - (SPLIT_ORDER.indexOf(b) + 1 || 99),
  );
  return (
    <div className="space-y-12">
      {names.map((name) => (
        <SplitResults key={name} split={metrics.splits[name]} />
      ))}
    </div>
  );
}
