import type { Metadata } from "next";

import { Pipeline } from "@/components/how/Pipeline";
import { Results } from "@/components/how/Results";
import { PREFER, WEIGHTS } from "@/lib/search/config";
import { loadMetrics } from "@/lib/site/data";
import { EVAL_DOC_URL } from "@/lib/site/links";

// Served whole from the build or the cache, never by running a function per visit (docs/PLAN.md
// 9.0): the build fails if anything here reads uncached data.
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "How search works",
  description: "How bostonbites turns open data into ranked results, and how well its search does on labeled queries.",
};

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <h2 id={id} className="text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function HowItWorks() {
  return (
    <div className="space-y-14 pt-4 sm:pt-8">
      <div className="max-w-3xl space-y-4">
        <h1 className="text-3xl leading-tight sm:text-4xl">How search works</h1>
        <p>
          bostonbites searches open data only: Overture Maps Places, OpenStreetMap tags and Wikivoyage text. Its search
          is measured against places graded for each test query by one written rubric, not guessed.
        </p>
      </div>

      <Section id="pipeline" title="From open data to a ranked list">
        <Pipeline />
      </Section>

      <Section id="relevance-score" title="What the relevance score means">
        <div className="max-w-3xl space-y-4">
          <p>
            Every result shows Relevance, a number out of 100: the place&apos;s ranking score as a share of the best score
            any place could get in that search, so it goes down the list in order. The score adds up to three parts, and a
            result lists the ones that count in its search:
          </p>
          <ul className="list-disc space-y-2 pl-6">
            <li>
              <strong>Description match</strong> (weight {WEIGHTS.rel}): how high the two ways of searching, matching
              words and matching meaning, ranked the place&apos;s description. 100 means first in both (or first in the
              only list, when search matches words only).
            </li>
            <li>
              <strong>Distance</strong> (weight {WEIGHTS.dist} from your location, {WEIGHTS.area.dist} from a neighborhood,
              square or T stop you name): 100 within {WEIGHTS.freeRadiusKm} km of your location, inside the named area or
              within {WEIGHTS.area.pointRadiusKm * 1000} m of the stop, then lower the farther away. It counts only when there is a place to measure from. The &quot;What matters to
              you&quot; slider raises that weight to {PREFER.balanced.dist}, or {PREFER.closest.dist} at Closest. Then the
              nearest match gets 100 and the number falls sooner, the best matches near you are added, and places that
              match your words much less well than the best one are left out.
            </li>
            <li>
              <strong>Features</strong> (weight {WEIGHTS.attr}): the share of the features you asked for, such as wifi or
              outdoor seating, that the place lists. It counts only when you ask for some.
            </li>
          </ul>
          <p>
            The number compares places within one search; numbers from two different searches don&apos;t compare, and it
            isn&apos;t the chance that a place is good. Visitor ratings don&apos;t change it.
          </p>
          <p>
            Naming a feature in your search only moves the places that list it up. The buttons under
            &quot;Filters&quot; hide every place that doesn&apos;t list it. OpenStreetMap doesn&apos;t say for every place,
            so a hidden place may still have it.
          </p>
          <p>
            Opening hours come from OpenStreetMap too, and most places have none there. &quot;Open now&quot; shows only
            places whose listed hours cover this moment, by Boston&apos;s clock, and never guesses for the others. Hours
            can be out of date and often differ on holidays, so check with the place before a long trip.
          </p>
        </div>
      </Section>

      <Section id="method" title="How it's measured">
        <div className="max-w-3xl space-y-4">
          <p>
            There are 60 test searches, written by someone who also worked on the search, approved by the project owner and each tagged with what it asks for: a cuisine, an
            attribute, a vibe, a dish, a location, or a combination. 40 are dev queries, used for tuning; the other 20
            are run once, at the end.
          </p>
          <p>
            For each query, the top 10 places from five systems are pooled: the two 2025 course rankers on today&apos;s
            data, keyword matches only, embedding matches only, and bostonbites. Each pooled place is graded automatically
            against one written rubric, from 0 (not relevant) to 3 (ideal), without seeing which system found it or
            where it ranked.
          </p>
          <dl className="space-y-2">
            <div>
              <dt className="inline font-mono">nDCG@10</dt>
              <dd className="inline">
                , the main measure: how close the top 10 comes to the best possible order of the graded places, from 0
                to 1.
              </dd>
            </div>
            <div>
              <dt className="inline font-mono">MRR@10</dt>
              <dd className="inline">: how high the first relevant place (graded 2 or 3) ranks.</dd>
            </div>
            <div>
              <dt className="inline font-mono">P@5</dt>
              <dd className="inline">: the share of the top 5 graded relevant.</dd>
            </div>
            <div>
              <dt className="inline font-mono">Recall@50</dt>
              <dd className="inline">: the share of the known relevant places found in the top 50.</dd>
            </div>
            <div>
              <dt className="inline font-mono">Judged@10</dt>
              <dd className="inline">
                : the share of the top 10 that has a grade. Below 0.9, the other numbers aren&apos;t trusted yet.
              </dd>
            </div>
          </dl>
          <p>
            Each number comes with a 95% interval from resampling the queries 10,000 times. A query is left out of a
            measure that can&apos;t be computed for it, rather than scored 0.
          </p>
        </div>
      </Section>

      <Section id="results" title="Results">
        <Results metrics={loadMetrics()} />
      </Section>

      <Section id="limits" title="Limits">
        <ul className="max-w-3xl list-disc space-y-2 pl-6">
          <li>
            The grades follow one written rubric applied automatically, not people&apos;s judgment, so they measure
            relevance by that rubric.
          </li>
          <li>40 dev queries can tell apart only large differences; the 20 test queries are the honest number.</li>
          <li>
            Recall only counts relevant places that some system put in its top 10. A relevant place no system found
            stays unknown.
          </li>
        </ul>
        <p className="max-w-3xl">
          The full method, the experiment log and the commands are in <a href={EVAL_DOC_URL}>docs/EVAL.md</a> on GitHub.
        </p>
      </Section>
    </div>
  );
}
