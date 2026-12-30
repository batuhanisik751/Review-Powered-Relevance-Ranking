import type { Metadata } from "next";
import { SiteLink } from "@/components/site/SiteLink";

import { REPO_URL } from "@/lib/site/links";

// Served whole from the build or the cache, never by running a function per visit (docs/PLAN.md
// 9.0): the build fails if anything here reads uncached data.
export const ensureStatic = "navigation";

export const metadata: Metadata = {
  title: "About",
  description: "Where bostonbites came from, the open data it uses and their licenses, privacy and accessibility.",
};

// Every fact on this page comes from the repo: README (Credit, License), docs/DATA_SOURCES.md
// (sources, licenses, OpenFreeMap terms) and docs/API.md (Privacy, Feedback). License links
// were checked live on 2026-12-09.
const LICENSES = {
  cdla: "https://cdla.dev/permissive-2-0/",
  apache: "https://www.apache.org/licenses/LICENSE-2.0",
  cc0: "https://creativecommons.org/publicdomain/zero/1.0/",
  odbl: "https://opendatacommons.org/licenses/odbl/1-0/",
  ccBySa: "https://creativecommons.org/licenses/by-sa/4.0/",
} as const;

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

function Source({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <li className="space-y-1">
      <h3 className="text-base">{name}</h3>
      <div className="space-y-1">{children}</div>
    </li>
  );
}

export default function About() {
  return (
    <div className="max-w-3xl space-y-14 pt-4 sm:pt-8">
      <div className="space-y-4">
        <h1 className="text-3xl leading-tight sm:text-4xl">About bostonbites</h1>
        <p>
          bostonbites finds food and drink in the Boston area from open data, and shows the words in each listing that
          matched your search. It runs on free tiers only. <SiteLink href="/how-it-works">How search works</SiteLink> explains
          the steps and how well it does.
        </p>
      </div>

      <Section id="origin" title="Where it came from">
        <p>
          Started as a 2025 course project by Agasti Mhatre, Praveen, Tanmay and the repository&apos;s maintainer. That code is kept unchanged on
          the <a href={`${REPO_URL}/tree/course-project-2025`}>course-project-2025 branch</a>. This version rebuilds it on
          open data, and measures it against the 2025 system on graded queries.
        </p>
        <p>
          The code is on <a href={REPO_URL}>GitHub</a> under the <a href={`${REPO_URL}/blob/main/LICENSE`}>MIT License</a>
          . The data keeps its own licenses, below.
        </p>
      </Section>

      <Section id="data" title="Data and licenses">
        <ul className="space-y-6">
          <Source name="Overture Maps Places">
            <p>Listings: names, categories, addresses and locations. Credit: Overture Maps Foundation, overturemaps.org.</p>
            <p>
              Each listing keeps the license of the provider it came from:{" "}
              <a href={LICENSES.cdla}>CDLA-Permissive-2.0</a> for Meta, Microsoft and most others,{" "}
              <a href={LICENSES.apache}>Apache-2.0</a> for Foursquare (with its{" "}
              <a href="https://opensource.foursquare.com/places-notice-txt/">notice</a>), and{" "}
              <a href={LICENSES.cc0}>CC0-1.0</a> for AllThePlaces. Overture lists them on its{" "}
              <a href="https://docs.overturemaps.org/attribution/">attribution page</a>.
            </p>
          </Source>
          <Source name="OpenStreetMap">
            <p>
              Tags such as vegan, wifi, outdoor seating and cuisine, opening hours, the outlines of neighborhoods and
              towns, and the T&apos;s stations and lines. Data{" "}
              <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>, available under the{" "}
              <a href={LICENSES.odbl}>Open Database License (ODbL)</a>.
            </p>
            <p>
              As the ODbL asks, each data refresh publishes the OpenStreetMap-derived attribute table, under the same
              license, as a download on the project&apos;s <a href={`${REPO_URL}/releases`}>Releases page</a>.
            </p>
          </Source>
          <Source name="Wikivoyage">
            <p>
              Descriptions of notable places, under <a href={LICENSES.ccBySa}>CC BY-SA 4.0</a> (
              <a href="https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft">Wikivoyage&apos;s terms</a>). Each excerpt
              links to the article it came from.
            </p>
          </Source>
          <Source name="The map">
            <p>
              Map tiles from <a href="https://openfreemap.org/">OpenFreeMap</a>: OpenFreeMap © OpenMapTiles Data from
              OpenStreetMap. The map is drawn with MapLibre GL JS (
              <a href="https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt">BSD-3-Clause</a>).
            </p>
          </Source>
          <Source name="Icons">
            <p>
              The pictures for each kind of place are icons from <a href="https://tabler.io/icons">Tabler Icons</a> (
              <a href="https://github.com/tabler/tabler-icons/blob/main/LICENSE">MIT</a>).
            </p>
          </Source>
          <Source name="Search">
            <p>
              Text is embedded with all-MiniLM-L6-v2 (<a href={LICENSES.apache}>Apache-2.0</a>, from{" "}
              <a href="https://huggingface.co/Xenova/all-MiniLM-L6-v2">Hugging Face</a>). Area names in queries come
              from OpenStreetMap and from Natural Earth, which is{" "}
              <a href="https://www.naturalearthdata.com/about/terms-of-use/">in the public domain</a>.
            </p>
          </Source>
        </ul>
      </Section>

      <Section id="privacy" title="Privacy">
        <ul className="list-disc space-y-2 pl-6">
          <li>
            If you use your location, it is used for that one search only, its further results and filters included,
            and is never stored or logged. It travels in the request itself, never in the page address.
          </li>
          <li>
            Votes store the query, the place, the vote and the time, and nothing about you: no location, IP address or
            cookie.
          </li>
          <li>
            Your saved places stay in your browser and are never sent to the site. Clearing the browser&apos;s data
            erases them.
          </li>
          <li>
            A shared list is in the link itself, so anyone who has the link can see its places. Opening one asks the
            site for those places, which it answers and doesn&apos;t store, and the list is never in the address the
            site sees.
          </li>
          <li>
            Ratings store the place, the stars and the time, and nothing about you: no location, IP address or cookie.
            Your browser keeps a note that you rated a place, so the form shows your rating; that note is never sent.
            Ratings come from bostonbites visitors and aren&apos;t verified, and the site takes a limited number a day.
          </li>
          <li>
            Your browser fetches the map tiles from OpenFreeMap, so those requests fall under its{" "}
            <a href="https://openfreemap.org/privacy/">privacy policy</a>. Your position is never sent there, but after
            you use your location, the tiles your browser asks for are around you. On phones, the results map loads only
            when you open it.
          </li>
          <li>
            &ldquo;Fix this listing&rdquo; is a plain link to OpenStreetMap: the site sends it nothing, and a note you
            leave there is public.
          </li>
          <li>
            &ldquo;See on Google Maps&rdquo; is a plain link: the site sends Google nothing. Following it opens Google
            Maps, which then falls under Google&apos;s <a href="https://policies.google.com/privacy">privacy policy</a>.
          </li>
          <li>
            The site&apos;s host, Vercel, keeps its own request log for an hour, with each request&apos;s path, the
            search words in it and the browser name.
          </li>
        </ul>
      </Section>

      <Section id="accessibility" title="Accessibility">
        <p>
          The aim is WCAG 2.2 at level AA. Every page is checked with axe, an automated checker, and the main flow
          (search, results, a place page) was walked through with the keyboard only. Automated checks miss some
          problems, so if something gets in your way, <a href={`${REPO_URL}/issues`}>open an issue on GitHub</a> and
          say which page and what happened.
        </p>
      </Section>
    </div>
  );
}
