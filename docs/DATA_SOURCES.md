# Data sources

Each source's license, the attribution the site must show, what may be displayed, and how often it updates.

These pages were read on 2026-12-08. Items marked **verify** were not confirmed from the source page; Phase 2.1 checks them before any adapter is written. This is a reading of public license pages, not legal advice.

## 1. Overture Maps Places (business listings)

- **Docs:** [Places guide](https://docs.overturemaps.org/guides/places/) · [Attribution](https://docs.overturemaps.org/attribution/) · [Place schema](https://docs.overturemaps.org/schema/reference/places/place/) (v2.0.0)
- **License:** CDLA-Permissive-2.0 or Apache-2.0, depending on the upstream source. Per-source examples from the guide:
  - AllThePlaces: CC0-1.0
  - Foursquare: Apache-2.0
  - Meta, Microsoft, BrightQuery, PinMeTo and Uberall: CDLA-Permissive-2.0
- **OSM content:** the Places theme contains no OpenStreetMap data, so on its own it carries no ODbL obligations. Joining it to OSM data may create an ODbL derivative database (see decision 0.8).
- **Attribution:**
  - cite "Overture Maps Foundation, overturemaps.org" with the access date
  - add per-source credits; Foursquare-sourced records need Foursquare's copyright notice and its NOTICE.txt (**verify** the exact text on the attribution page)
  - when shown together with OSM data: "© OpenStreetMap contributors, Overture Maps Foundation"
- **Display:** allowed (permissive licenses). Keep the license texts reachable from the About page.
- **Access:**
  - public buckets, monthly dated releases: `s3://overturemaps-us-west-2/release/<release>/theme=places/type=place/*` or `https://overturemapswestus2.blob.core.windows.net/release/<release>/theme=places/type=place/*`
  - the newest release seen was `2026-11-18.0`; find the current one from the [STAC catalog](https://stac.overturemaps.org/) and don't hard-code it
  - read the files with DuckDB or the `overturemaps` Python CLI
  - anonymous access is implied ("freely available") but not stated outright (**verify** with a test read)
- **Fields we need** (exact names from the schema): `id`, `geometry` (Point), `names` (`primary`, `common`), `basic_category`, `taxonomy` (`primary`, `hierarchy`, `alternates`), `confidence` (0–1, existence), `operating_status`, `addresses[]` (`freeform`, `locality`, `postcode`, `region`, `country`), `websites`, `phones`, `brand`, `sources`.
  - The old `categories` field was **removed as of the September 2026 release**. Use `basic_category` / `taxonomy`.
  - Drop records whose `operating_status` is `permanently_closed`.
- **Cadence:** monthly.

## 2. OpenStreetMap (attribute tags: vegan, wifi, outdoor seating, cuisine)

- **Docs:** [Copyright and license](https://www.openstreetmap.org/copyright) · [Overpass API wiki](https://wiki.openstreetmap.org/wiki/Overpass_API)
- **License:** Open Database License (ODbL). "If you alter or build upon our data, you may distribute the result only under the same license."
- **Attribution:**
  - show "© OpenStreetMap contributors" and make clear the data is available under the ODbL
  - linking to https://www.openstreetmap.org/copyright is accepted
- **Share-alike (decision 0.8):** each refresh publishes the OSM-derived attribute table under the ODbL as a GitHub Release asset, and the About page links to it. The produced-works rules in the ODbL legal text and the OSMF attribution guidelines weren't read (**verify** in Phase 2.1).
- **Access (decision 0.9):**
  - download a Geofabrik Massachusetts extract and filter it locally to the Boston bbox
  - don't call the public Overpass API from the site or the refresh job; its wiki says use "in websites and apps … is strongly discouraged"
  - the Geofabrik download page and its update frequency still need checking (**verify**)
- **Tiles:** OSM's own tile servers are not for third-party apps ("we cannot provide a free-of-charge map API or map tiles for third-parties"). The site uses OpenFreeMap (section 4).
- **Cadence:** extracts are refreshed by Geofabrik (**verify** how often); we pull monthly with Overture.

## 3. Wikivoyage (descriptive text for notable places)

- **Docs:** [Copyleft](https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft) · [Listings](https://en.wikivoyage.org/wiki/Wikivoyage:Listings)
- **License:** CC BY-SA 4.0. Reuse requires attribution and keeping derivative works under the same license; online re-users usually link back to the article.
- **Display:**
  - shown excerpts stay CC BY-SA 4.0, labeled as such, and link to the source article
  - images have their own licenses; don't use them
- **Format:** listing templates of type `see`, `do`, `buy`, `eat`, `drink`, `sleep`, `go` and generic `listing`. We use **`eat` and `drink`**.
  - Parameters: `name`, `alt`, `url`, `address`, `directions`, `lat`, `long`, `phone`, `tollfree`, `email`, `fax`, `hours`, `checkin`, `checkout`, `image`, `price`, `wikidata`, `wikipedia`, `lastedit`, `content`.
  - `lat` and `long` must be given together.
- **Access:** the Boston article(s) and district pages through the MediaWiki API or the dumps (**verify** the API etiquette and User-Agent rules).

## 4. OpenFreeMap (map tiles)

- **Docs:** [openfreemap.org](https://openfreemap.org); the terms page at `/tos/` hasn't been read (**verify**).
- **Cost/limits:** free, no API keys or registration, "no limits on the number of map views or requests". Commercial use is allowed. There's no SLA, so the results list must work without the map.
- **Attribution:** "OpenFreeMap © OpenMapTiles Data from OpenStreetMap". MapLibre shows it automatically.

## 5. Yelp Open Dataset (not used; recorded for the 2025 baseline only)

- **Page:** https://www.yelp.com/dataset, which redirects to [business.yelp.com/data/resources/open-dataset](https://business.yelp.com/data/resources/open-dataset/). [Terms of Use](https://s3-media0.fl.yelpcdn.com/assets/srv0/engineering_pages/f64cb2d3efcc/assets/vendor/Dataset_User_Agreement.pdf) dated 2023-07-07.
- **Advertised:** 150,346 businesses, 6,990,280 reviews, 11 metropolitan areas, 200,100 pictures. The page shows no release or "last updated" date and says the data is "intended for educational use."
- **Why it's not used:**
  - the terms allow academic use only (§3)
  - they forbid publicly displaying the data, especially reviews (§4A)
  - they forbid publishing metrics about it on a website without consent (§4E)
  - they run for 12 months, after which the data must be deleted (§10)
- **Consequence:** the 2025 baselines are rebuilt as *algorithms* and evaluated on the open-data index. No Yelp data is downloaded.

## 6. City bounds (config/cities.json)

- **Boston:** center and bounding box from Nominatim's search for "Boston, Massachusetts, United States", which returned OpenStreetMap relation 2315704 (`addresstype` city). Read 2026-12-08.
- **License:** © OpenStreetMap contributors, ODbL (the same credit as section 2).
- **How we use Nominatim:** one manual lookup per city, sent with an identifying User-Agent. Nothing automated.
