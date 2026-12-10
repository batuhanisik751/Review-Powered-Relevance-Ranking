import { useId } from "react";

/** The steps from open data to a ranked list (README "How it works" and "The data pipeline"). */
const STEPS = [
  {
    name: "Collect",
    when: "refresh",
    text: "A dated snapshot of each source: Overture Maps Places for listings, OpenStreetMap for tags such as vegan, wifi or outdoor seating, and Wikivoyage for descriptions.",
  },
  {
    name: "Merge",
    when: "refresh",
    text: "The same place from different sources, within 50 m and with matching names, becomes one place with a short profile.",
  },
  {
    name: "Embed",
    when: "refresh",
    text: "An embedding model turns each profile, and longer text split to fit it, into a vector. The result is a new index version in Postgres with pgvector. It replaces the live one only if its nDCG@10 on the dev queries below is no more than 0.02 lower.",
  },
  {
    name: "Match",
    when: "search",
    text: "A search looks for places by their words and by the meaning of their text (the embeddings), and combines the two lists.",
  },
  {
    name: "Rank",
    when: "search",
    text: "The combined list is re-ranked by relevance, distance and attributes. Each result shows the words in its listing that matched.",
  },
] as const;

const BOX_W = 60;
const GAP = 15;
const BOX_Y = 30;
const BOX_H = 40;

/** The pipeline as a small diagram, and the same steps as a numbered list. */
export function Pipeline() {
  const titleId = useId();
  const firstSearch = STEPS.findIndex((s) => s.when === "search");
  const x = (i: number) => i * (BOX_W + GAP);
  const groups = [
    { label: "At each data refresh", from: 0, to: firstSearch - 1 },
    { label: "For each search", from: firstSearch, to: STEPS.length - 1 },
  ];
  return (
    <div className="space-y-6">
      <svg
        role="img"
        aria-labelledby={titleId}
        viewBox={`0 0 ${x(STEPS.length - 1) + BOX_W} ${BOX_Y + BOX_H + 2}`}
        className="w-full max-w-xl"
      >
        <title id={titleId}>
          {`The steps from open data to ranked results: ${STEPS.map((s) => s.name.toLowerCase()).join(", ")}. The list below describes each one.`}
        </title>
        {groups.map((g) => (
          <g key={g.label}>
            <text x={x(g.from)} y={10} fontSize={10} className="fill-muted">
              {g.label}
            </text>
            <line x1={x(g.from)} x2={x(g.to) + BOX_W} y1={18} y2={18} className="stroke-field" strokeWidth={1} />
          </g>
        ))}
        {STEPS.map((s, i) => (
          <g key={s.name}>
            <rect x={x(i)} y={BOX_Y} width={BOX_W} height={BOX_H} rx={4} className="fill-panel stroke-field" />
            <text x={x(i) + BOX_W / 2} y={BOX_Y + 15} fontSize={9} textAnchor="middle" className="fill-muted">
              {i + 1}
            </text>
            <text
              x={x(i) + BOX_W / 2}
              y={BOX_Y + 30}
              fontSize={11}
              textAnchor="middle"
              className="fill-ink font-mono"
            >
              {s.name}
            </text>
            {i < STEPS.length - 1 && (
              <path
                d={`M ${x(i) + BOX_W + 5} ${BOX_Y + BOX_H / 2 - 4} l 5 4 l -5 4`}
                fill="none"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="stroke-muted"
              />
            )}
          </g>
        ))}
      </svg>
      <ol className="max-w-3xl list-decimal space-y-3 pl-6">
        {STEPS.map((s) => (
          <li key={s.name}>
            <strong className="font-mono font-medium">{s.name}</strong>{" "}
            <span className="text-muted">({s.when === "refresh" ? "at each data refresh" : "for each search"}).</span>{" "}
            {s.text}
          </li>
        ))}
      </ol>
    </div>
  );
}
