import { useId } from "react";

import type { SplitMetrics } from "@/lib/site/data";
import { formatScore } from "@/lib/site/format";
import { SITE_SYSTEM, systemName } from "@/lib/site/systems";

// Emphasis form: the site's system in blue, the 2025 system in gray, from the theme
// (globals.css --bb-chart-site and --bb-chart-base, decision F.16). Checked with the dataviz
// validator on each theme's page: day #1C5DB8 and #7A8799 on #F6F9FC (protan ΔE 16.2,
// normal-vision ΔE 18.0), night #5B9BF5 and #66758B on #0C1726 (deutan ΔE 16.4, normal-vision
// ΔE 17.0); lightness band and 3:1 contrast pass in both. The gray fails the chroma floor on
// purpose, since it is the de-emphasis gray.
const SITE_BAR = "var(--color-chart-site)";
const BASELINE_BAR = "var(--color-chart-base)";

const W = 360; // viewBox width; the svg scales to its column
const LABEL_W = 78; // intent names
const TIP_W = 38; // value labels past the bar ends
const PLOT_W = W - LABEL_W - TIP_W;
const BAR_H = 10;
const BAR_GAP = 2; // the surface gap between a row's two bars
const ROW_H = 34;
const AXIS_H = 22;
const TICKS = [0, 0.25, 0.5, 0.75, 1];
const R = 4; // rounded data end

/** A bar from the baseline at x0, square there and rounded at its data end. */
function barPath(x0: number, y: number, w: number): string {
  if (w <= 0) return "";
  const r = Math.min(R, w, BAR_H / 2);
  return `M ${x0} ${y} h ${w - r} a ${r} ${r} 0 0 1 ${r} ${r} v ${BAR_H - 2 * r} a ${r} ${r} 0 0 1 ${-r} ${r} h ${-(w - r)} z`;
}

/** Mean nDCG@10 per intent for the site and the 2025 system, as bars and as a table. */
export function IntentChart({ split }: { split: SplitMetrics }) {
  const titleId = useId();
  const descId = useId();
  const rows = split.byIntent ?? [];
  const present = new Set(split.systems.map((s) => s.system));
  const series = [
    { id: SITE_SYSTEM, color: SITE_BAR },
    { id: split.baseline, color: BASELINE_BAR },
  ].filter((s) => present.has(s.id));
  if (rows.length === 0 || series.length === 0) return null;

  const height = rows.length * ROW_H + AXIS_H;
  const xOf = (v: number) => LABEL_W + Math.max(0, Math.min(1, v)) * PLOT_W;
  const names = series.map((s) => systemName(s.id));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {series.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm" style={{ background: s.color }} />
              {systemName(s.id)}
            </li>
          ))}
        </ul>
        <svg
          role="img"
          aria-labelledby={`${titleId} ${descId}`}
          viewBox={`0 0 ${W} ${height}`}
          className="w-full max-w-md"
        >
          <title id={titleId}>{`nDCG@10 by intent, ${split.split} queries: ${names.join(" and ")}`}</title>
          <desc id={descId}>
            {`Horizontal bars from 0 to 1, one pair per intent, ${names.join(" first, then ")}. The same numbers are in the table beside the chart.`}
          </desc>
          {TICKS.map((t) => (
            <g key={t}>
              <line
                x1={xOf(t)}
                x2={xOf(t)}
                y1={0}
                y2={rows.length * ROW_H}
                strokeWidth={1}
                className={t === 0 ? "stroke-field" : "stroke-rule"}
              />
              <text x={xOf(t)} y={height - 6} fontSize={11} textAnchor="middle" className="fill-muted tabular-nums">
                {t === 0 ? "0" : t.toFixed(2).replace(/0$/, "")}
              </text>
            </g>
          ))}
          {rows.map((row, i) => {
            const top = i * ROW_H + (ROW_H - (series.length * BAR_H + (series.length - 1) * BAR_GAP)) / 2;
            const empty = series.every((s) => row.systems[s.id] === null || row.systems[s.id] === undefined);
            const readout = empty
              ? `${row.intent}: no scored queries`
              : `${row.intent} (${row.queries} queries): ${series
                  .map((s) => `${systemName(s.id)} ${formatScore(row.systems[s.id])}`)
                  .join(", ")}`;
            return (
              <g key={row.intent}>
                <text x={LABEL_W - 8} y={i * ROW_H + ROW_H / 2 + 4} fontSize={12} textAnchor="end" className="fill-ink">
                  {row.intent}
                </text>
                {empty ? (
                  <text x={LABEL_W + 6} y={i * ROW_H + ROW_H / 2 + 4} fontSize={11} className="fill-muted">
                    no scored queries
                  </text>
                ) : (
                  series.map((s, j) => {
                    const v = row.systems[s.id];
                    if (v === null || v === undefined) return null;
                    const y = top + j * (BAR_H + BAR_GAP);
                    return (
                      <g key={s.id}>
                        <path d={barPath(LABEL_W, y, xOf(v) - LABEL_W)} fill={s.color} data-value={v.toFixed(3)} />
                        {s.id === SITE_SYSTEM && (
                          <text x={xOf(v) + 4} y={y + BAR_H - 1} fontSize={11} className="fill-ink tabular-nums">
                            {v.toFixed(3)}
                          </text>
                        )}
                      </g>
                    );
                  })
                )}
                {/* The whole row is the hover target; it reads out every series. */}
                <rect x={0} y={i * ROW_H} width={W} height={ROW_H} fill="transparent">
                  <title>{readout}</title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>
      <div role="region" aria-label={`nDCG@10 by intent, ${split.split} queries, as a table`} tabIndex={0} className="overflow-x-auto">
        <table className="data-table">
          <caption>Mean nDCG@10 by intent, the numbers in the chart</caption>
          <thead>
            <tr>
              <th scope="col">Intent</th>
              <th scope="col">Queries</th>
              {series.map((s) => (
                <th scope="col" key={s.id}>
                  {systemName(s.id)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const empty = series.every((s) => row.systems[s.id] === null || row.systems[s.id] === undefined);
              return (
                <tr key={row.intent}>
                  <th scope="row">{row.intent}</th>
                  <td>{row.queries}</td>
                  {empty ? (
                    <td colSpan={series.length}>No scored queries</td>
                  ) : (
                    series.map((s) => <td key={s.id}>{formatScore(row.systems[s.id])}</td>)
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
