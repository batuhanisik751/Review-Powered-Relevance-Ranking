# Data sources

Each source's license, the attribution the site must show, what may be displayed, and how often it updates.

These pages were read on 2026-12-08, and the open **verify** items were checked the same day (Phase 2.1). Items still marked **verify** are not needed before launch. This is a reading of public license pages, not legal advice.

## 1. Overture Maps Places (business listings)

- **Docs:** [Places guide](https://docs.overturemaps.org/guides/places/) · [Attribution](https://docs.overturemaps.org/attribution/) · [Place schema](https://docs.overturemaps.org/schema/reference/places/place/) (v2.0.0)
- **License:** CDLA-Permissive-2.0 or Apache-2.0, depending on the upstream source. Per-source examples from the guide:
  - AllThePlaces: CC0-1.0
  - Foursquare: Apache-2.0
  - Meta, Microsoft, BrightQuery, PinMeTo and Uberall: CDLA-Permissive-2.0
- **OSM content:** the Places theme contains no OpenStreetMap data, so on its own it carries no ODbL obligations. Joining it to OSM data may create an ODbL derivative database (see decision 0.8).
- **Attribution:**
  - cite "Overture Maps Foundation, overturemaps.org" with the access date
  - add per-source credits: the attribution page lists each Places source as "Data from <Source>" with its license (CDLA Permissive 2.0 for Meta, Microsoft and most others; CC0 1.0 for AllThePlaces; Apache 2.0 for Foursquare)
  - Foursquare: its [NOTICE](https://opensource.foursquare.com/places-notice-txt/) asks re-users to provide the Apache 2.0 license, mark changes, and preserve the full NOTICE text. For data served through an API, it recommends putting the NOTICE text in the API's developer documentation (so `docs/API.md` carries it in Phase 6, and the About page links it)
  - when shown together with OSM data: "© OpenStreetMap contributors, Overture Maps Foundation"
  - **Re-read 2026-12-15 (Phase 9.3 audit)** ([attribution page](https://docs.overturemaps.org/attribution/), "Last updated on May 15, 2026"): the Places section credits Meta, Microsoft, PinMeTo, Krick, RenderSEO, DAC, BrightQuery, Birdeye, Uberall and OpenTravel Alliance under CDLA Permissive 2.0, Foursquare under Apache 2.0 (with its NOTICE.txt, noting the data "was transformed to the Overture schema"), and AllThePlaces under CC0 1.0. The access date belongs to the page's citation for publications; the site shows each source's data date in its footer instead. The About page's grouping (CDLA-Permissive-2.0 for Meta, Microsoft and most others, Apache-2.0 for Foursquare, CC0-1.0 for AllThePlaces) still covers every provider.
  - **Providers in Boston's data** (2026-11-18.0 release, the 2026-12-08 snapshot, confidence 0.5 or more; a place can have several): Overture 7,755, Overture-signals 6,740, Meta 4,186, Foursquare 1,491, BrightQuery 1,393, Microsoft 615, AllThePlaces 65, Uberall 20, RenderSEO 2, DAC 2, Birdeye 1. So the Foursquare NOTICE applies to the live data.
- **Display:** allowed (permissive licenses). Keep the license texts reachable from the About page.
- **Access:**
  - public buckets, monthly dated releases: `s3://overturemaps-us-west-2/release/<release>/theme=places/type=place/*` or `https://overturemapswestus2.blob.core.windows.net/release/<release>/theme=places/type=place/*`
  - the current release is the `latest` field of [catalog.json](https://stac.overturemaps.org/catalog.json) (`2026-11-18.0` on 2026-12-08); read it at fetch time and record it, don't hard-code it
  - read the files with DuckDB, filtering on the `bbox` column so only the matching row groups are fetched
  - anonymous access: the docs' own example uses `aws s3 cp --no-sign-request`, and an unsigned listing of the 2026-11-18.0 places prefix worked on 2026-12-08 (16 files, 12.05 GB in total)
- **Fields we need** (exact names from the schema): `id`, `geometry` (Point), `names` (`primary`, `common`), `basic_category`, `taxonomy` (`primary`, `hierarchy`, `alternates`), `confidence` (0–1, existence), `operating_status`, `addresses[]` (`freeform`, `locality`, `postcode`, `region`, `country`), `websites`, `phones`, `brand`, `sources`.
  - The old `categories` field was **removed as of the September 2026 release**. Use `basic_category` / `taxonomy`.
  - **Addresses as sent** (2026-11-18.0 release, Boston): `freeform` is usually the street ("425 Cambridge St"), but some rows put the whole postal address in it, sometimes repeated ("700 Atlantic Ave, Boston, MA, Boston, 02110, Boston, MA 2110, USA"), often with `locality` empty; one `locality` is in Cyrillic ("Бостон"), and two names are UTF-8 read as Windows-1252 ("CafÃ©"). The adapter takes the country, state, ZIP and town off the end of `freeform`, uses `locality` as the town when it's in Latin letters, and repairs such names (decision C.11).
  - **Food and drink:** keep places whose `taxonomy.hierarchy` starts with `food_and_drink` (the guide's example hierarchy: `[food_and_drink, restaurant, casual_eatery, …]`).
  - `operating_status` is one of `open`, `temporarily_closed`, `permanently_closed`. Drop `permanently_closed`. Some rows have none; those that only Foursquare lists are dropped too (F.38).
  - `confidence` (0–1) says how sure Overture is that the place exists. The guide says it "is not calibrated to be strictly comparable across providers" and gives no recommended cut-off, so the threshold is chosen from the Boston data in Phase 2 and recorded in `DECISIONS.md`.
- **ID stability** (read 2026-12-08):
  - [GERS stability](https://docs.overturemaps.org/gers/stability/): Overture "commits to stability for the feature types in the GERS registry", and `place` is one of them, so it "intends to keep those IDs stable release over release". It is an intent, not a guarantee.
  - The same page says splits and merges produce new IDs, a place moved more than "a few hundred metres" gets a new one, and names are part of how places are matched, so a rename can break the match.
  - Old-to-new ID mapping ("traceability") is not published. The [Data Changelog](https://docs.overturemaps.org/gers/changelog/) lists IDs as added, removed, data_changed or unchanged, with no link between a removed ID and its replacement.
  - So eval labels can lose their place after a refresh (decision 4.5).
- **Cadence:** monthly.

## 2. OpenStreetMap (attribute tags: vegan, wifi, outdoor seating, cuisine)

- **Docs:** [Copyright and license](https://www.openstreetmap.org/copyright) · [Overpass API wiki](https://wiki.openstreetmap.org/wiki/Overpass_API)
- **License:** Open Database License (ODbL). "If you alter or build upon our data, you may distribute the result only under the same license."
- **Attribution:**
  - show "© OpenStreetMap contributors" and make clear the data is available under the ODbL
  - linking to https://www.openstreetmap.org/copyright is accepted
- **Attribution on the site** ([OSMF Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)): credit "OpenStreetMap" and make clear the data is under the ODbL, for example by linking the word "OpenStreetMap" to https://www.openstreetmap.org/copyright. Put it near the results or where users expect credits.
- **Share-alike (decision 0.8):** each refresh publishes the OSM-derived attribute table under the ODbL as a GitHub Release asset, and the About page links to it. The guidelines say a derivative database must carry the OSM attribution and the ODbL text or a link to it, in the data or a readme. So the CSV starts with that notice.
- **Produced Work vs database** ([OSMF guideline](https://osmfoundation.org/wiki/Licence/Community_Guidelines/Produced_Work_-_Guideline)): a result "intended for the extraction of the original data" is a database; otherwise it is a Produced Work. Search result pages read as a Produced Work; the attribute CSV is a database. The guideline also says the database behind a published Produced Work must be offered under ODbL section 4.6, which the Release asset does.
- **Access (decision 0.9):**
  - download a Geofabrik Massachusetts extract and filter it locally to the Boston bbox
  - don't call the public Overpass API from the site or the refresh job; its wiki says use "in websites and apps … is strongly discouraged"
  - file: [`massachusetts-latest.osm.pbf`](https://download.geofabrik.de/north-america/us/massachusetts.html), 312,563,745 bytes (298 MB) on 2026-12-08, "License: ODbL 1.0". Public extracts don't include user names, user IDs or changeset IDs.
- **Tiles:** OSM's own tile servers are not for third-party apps ("we cannot provide a free-of-charge map API or map tiles for third-parties"). The site uses OpenFreeMap (section 4).
- **ID stability** (read 2026-12-08):
  - [Elements](https://wiki.openstreetmap.org/wiki/Elements): nodes, ways and relations "have separate ID spaces", so an element is identified by its type and ID together (our keys are `osm:node/<id>` style).
  - [Permanent ID](https://wiki.openstreetmap.org/wiki/Permanent_ID) (a work-in-progress proposal): "the OSM id alone is not stable enough". Its examples: a restaurant node may become a building or a relation, and a way may be split. Neither page promises that IDs stay the same.
  - So eval labels can lose their place after a refresh (decision 4.5).
- **Town boundaries** (decision C.10): the same extract's `boundary=administrative` areas at `admin_level` 8, the level of Boston (`border_type` city) and the state's other cities and towns (350 areas in the 2026-12-08 extract, counted 2026-12-09). The ones that overlap the Boston bbox (25) are kept in the OSM snapshot as `towns.json`, so a place no source gives a town gets the one it lies in. Same license and credit as the rest of the OSM data: each data release lists those places and their towns in `osm-towns-<date>.csv`, beside the attribute table (decision F.9).
- **Opening hours** (decision F.35): the same extract's `opening_hours` tags, kept as written and read by `engine/hours.py` into minutes of the week. The language is described at https://wiki.openstreetmap.org/wiki/Key:opening_hours/specification (version 0.7.4, read 2026-12-22). The published attribute table has every tag of each record, this one included.
- **Neighborhood and town outlines** (decisions F.32 and F.33): `engine areas build` reads the same extract's `place=suburb` areas inside Boston and the town boundaries above, keeps those with at least 10 live places (25 and 17 on 2026-12-22), simplifies them to 5 m and writes `config/areas.json`, which the neighborhood pages use. A database derived from OpenStreetMap, so it is under the ODbL too, and says so in its `sources`.
- **Cadence:** Geofabrik rebuilds its extracts daily ([technical notes](https://download.geofabrik.de/technical.html)); we pull monthly with Overture.

## 3. Wikivoyage (descriptive text for notable places)

- **Docs:** [Copyleft](https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft) · [Listings](https://en.wikivoyage.org/wiki/Wikivoyage:Listings)
- **License:** CC BY-SA 4.0. Reuse requires attribution and keeping derivative works under the same license; online re-users usually link back to the article.
- **Display:**
  - shown excerpts stay CC BY-SA 4.0, labeled as such, and link to the source article
  - images have their own licenses; don't use them
- **Format:** listing templates of type `see`, `do`, `buy`, `eat`, `drink`, `sleep`, `go` and generic `listing`. We use **`eat` and `drink`**.
  - Parameters: `name`, `alt`, `url`, `address`, `directions`, `lat`, `long`, `phone`, `tollfree`, `email`, `fax`, `hours`, `checkin`, `checkout`, `image`, `price`, `wikidata`, `wikipedia`, `lastedit`, `content`.
  - `lat` and `long` must be given together.
- **Pages:** [Boston](https://en.wikivoyage.org/wiki/Boston) keeps its individual listings in 13 district articles: Downtown, North End, Back Bay-Beacon Hill, Fenway-Kenmore, South End, South Boston, Charlestown, East Boston, Allston-Brighton, Jamaica Plain-Mission Hill, Dorchester, Roxbury and Outer Neighborhoods (titles `Boston/<District>`). The fetcher lists the `Boston/` subpages through the API instead of hard-coding them.
- **Access:** the MediaWiki API, following [API:Etiquette](https://www.mediawiki.org/wiki/API:Etiquette) (one request at a time, `maxlag`, gzip, several titles per request) and the [User-Agent policy](https://foundation.wikimedia.org/wiki/Policy:User-Agent_policy): `<client>/<version> (<contact>)`, where the contact is a website or email. Generic agents may get HTTP 403.
- **Attribution:** [Wikivoyage:Copyleft](https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft) says online re-users usually link back to the article, and derivative text stays CC BY-SA 4.0 with that licensing disclosed.

## 4. OpenFreeMap (map tiles)

- **Docs:** [openfreemap.org](https://openfreemap.org), [terms](https://openfreemap.org/tos/) (updated 2026-11-24) and [privacy](https://openfreemap.org/privacy/) (updated 2026-12-05), read 2026-12-09.
- **Terms:** a free service provided "as-is", with no warranties; the site "may discontinue it at any time without notice". It may use Cloudflare as a CDN. Integrators must be 18 or older. Hungarian law governs.
- **Privacy:** access logs hold no IP addresses by default. Error logs may hold the IP address and the requested URL, and are deleted after 7 days. During abuse or a security incident, IP logging may be turned on for up to 30 days. A map on this site sends the visitor's browser to tiles.openfreemap.org, so these apply to those requests. The visitor's position is never sent there: the map shows only the results, though after "Use my location" those results, and so the tiles asked for, are near the visitor. On phones the map loads only after "Show map".
- **Style:** the dark style, `https://tiles.openfreemap.org/styles/dark` (answered 200 with a style JSON on 2026-12-09). The tiles' TileJSON carries the credit, which MapLibre shows on the map.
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
- **Town level** (`town_admin_level`, "8"): read from the same extract (section 2, town boundaries), 2026-12-09.
- **State short forms** (`region_short`, "MA" and "Mass."): the `ref` and `short_name` tags of the Massachusetts boundary relation (`boundary=administrative`, `admin_level=4`) in the Geofabrik extract of the OpenStreetMap data (section 2), read 2026-12-09. Data © OpenStreetMap contributors, ODbL 1.0.
- **License:** © OpenStreetMap contributors, ODbL (the same credit as section 2).
- **How we use Nominatim:** one manual lookup per city, sent with an identifying User-Agent. Nothing automated.

## 7. Embedding models

All are 384-dimensional (so `vector(384)` fits each) and have ONNX builds that both Python (onnxruntime) and the site (transformers.js) load from the same Hugging Face repo at a pinned revision. Read 2026-12-08 from each repo's API entry and config files.

| Key | ONNX repo (revision) | License | Pooling | Query prefix | Max tokens | fp32 files |
|---|---|---|---|---|---|---|
| `minilm` | [Xenova/all-MiniLM-L6-v2](https://huggingface.co/Xenova/all-MiniLM-L6-v2) (`751bff3`) | Apache-2.0 | mean, normalized | none | 256 (`sentence_bert_config.json` of sentence-transformers/all-MiniLM-L6-v2) | 91 MB |
| `arctic-s` | [Snowflake/snowflake-arctic-embed-s](https://huggingface.co/Snowflake/snowflake-arctic-embed-s) (`e596f50`) | Apache-2.0 | CLS, normalized | `Represent this sentence for searching relevant passages: ` | 512 | 134 MB |
| `granite-small` | [onnx-community/granite-embedding-small-english-r2-ONNX](https://huggingface.co/onnx-community/granite-embedding-small-english-r2-ONNX) (`1dc7835`), from ibm-granite/granite-embedding-small-english-r2 | Apache-2.0 | CLS (we normalize) | none | 8192 | 197 MB |

`minilm` is the 2025 model, kept so the baseline comparison is fair. Pooling, prefixes and max lengths come from each original repo's `1_Pooling/config.json`, `config_sentence_transformers.json` and `sentence_bert_config.json`. Quality is not assumed: Phase 5 compares them on the eval set.

### Cross-encoder candidate (Task 5.5; read, not downloaded)

Read 2026-12-09 from the Hugging Face model API (`/api/models/<repo>?blobs=true`, file list and sizes only; no model file was downloaded).

- **Repo:** [Xenova/ms-marco-MiniLM-L-6-v2](https://huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2) at revision `a091443`, a transformers.js ONNX build of [cross-encoder/ms-marco-MiniLM-L6-v2](https://huggingface.co/cross-encoder/ms-marco-MiniLM-L6-v2) (its `base_model`). The ONNX repo states no license of its own; the base model is Apache-2.0.
- **Files the site would load:** `onnx/model.onnx` 90,992,115 bytes (fp32) or `onnx/model_quantized.onnx` 23,143,499 bytes (8-bit), plus `tokenizer.json` 711,396, `tokenizer_config.json` 1,242 and `config.json` 824 bytes.
- **Fit:** see decision 5.6.

## 8. Natural Earth populated places (query parser only)

Read 2026-12-08.

- **What:** 1:10m populated places, "simple" variant, version 5.1.2: 7,342 places with name, ASCII name, admin-1 (state) and country names. Only the attribute table (`.dbf`, 11 MB, UTF-8 per its `.cpg`) is used; no map shapes.
- **License:** public domain. The terms say "No permission is needed to use Natural Earth. Crediting the authors is unnecessary." (https://www.naturalearthdata.com/about/terms-of-use/)
- **Where from:** the Natural Earth vector repository, https://github.com/nvkelso/natural-earth-vector (`10m_cultural/ne_10m_populated_places_simple.*`, branch `master`). The files read 2026-12-08 are pinned by sha256 in `engine/gazetteer.py` (`.dbf` db147a14…27654, `.cpg` 3ad3031f…9824), so the build stops if the repository's copy changes. The download page (https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) links a zip, but its link answered HTTP 500 to scripted requests, and the plain path 404.
- **Use:** `engine gazetteer build` turns it into the `outside` list of `config/gazetteer.json`, so the parser can answer "pizza in san francisco" with "search covers the Boston area". Names inside a supported city's widened box (with their state and country), the city's address towns, and words used in 2 or more local place names are left out. See decision 3.5. A name used locally that names a city with a `pop_max` of 1,000,000 or more goes in `outside_after_in` instead: it counts as outside only after "in" ("pizza in new york"), see decision C.1. A cached `.dbf` that matches its pin is reused without a request.

## 9. OpenStreetMap neighborhoods (query parser only)

Read 2026-12-08.

- **What:** objects tagged `place=neighbourhood`, `suburb`, `quarter` or `square` with a `name`, from the same Geofabrik Massachusetts extract as section 2: points, closed ways and multipolygon relations. For an outline, the gazetteer keeps its center (area-weighted centroid) and the radius of a circle with the same area; a point gets no radius.
- **License:** © OpenStreetMap contributors, ODbL 1.0 (the same credit as section 2). `config/gazetteer.json` lists it in its `sources` with the decision 2.13 wording; the file's first note says it combines sources under their own licenses, which the repository's MIT license doesn't cover.
- **Use:** `engine gazetteer build` writes them as each city's `areas`, so "pizza in the north end" searches around the North End (decision 3.10). In Boston's widened box: 348 names, 134 with an outline. Names used for different places 1.5 km or more apart are left out.

## 10. OpenStreetMap stations (the T's stops)

Read 2026-12-30.

- **What:** the MBTA's stations and the routes that stop at them, from the same Geofabrik Massachusetts extract as section 2: `railway=station` or `halt`, `public_transport=station`, and the route relations whose stops give each station its lines and the lines' colors. Within the covered area and 10 km around it: 195 stations.
- **License:** © OpenStreetMap contributors, ODbL 1.0 (the same credit as section 2). `config/stations.json` is a database derived from OpenStreetMap, so it is under the ODbL too, and says so in its `sources`.
- **Use:** `engine stations build` writes the file (about 15 seconds, no download). The query parser looks stop names up in it, and a place's page the nearest stop (decision F.42).
- **Checked against, not copied from:** the MBTA's public API (`https://api-v3.mbta.com/stops`, no key, about 20 requests a minute). Each line's stops were compared by position.
