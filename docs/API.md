# Search API

The site's JSON API, under `/api/v1`. Locally, `make web` serves it at `http://localhost:3000`. Decisions behind it are in [DECISIONS.md](DECISIONS.md) (Phase 3 for search, 6.1–6.4 for this API).

| Endpoint | What it does | Cached by the CDN |
|---|---|---|
| `GET /search` | A search without a location | 1 hour |
| `POST /search` | A search with a location (or without) | never |
| `GET /places/{key}` | One place, with its sources and evidence | 1 hour |
| `GET /cities` | The cities covered | 1 day |
| `GET /health` | Whether the app is up; with `?db=1`, also the database and live index | never |
| `GET /metrics` | The latest eval results | 1 day |
| `POST /feedback` | An anonymous thumbs up or down on a result | never |

Every answer, errors included, is JSON in one shape. An unknown path under `/api/v1` is a 404, a method an endpoint doesn't take a 405 with `Allow` set, and a path that isn't valid URL encoding a 400 (see [Errors](#errors)). `HEAD` works wherever `GET` does.

## Search

`GET /api/v1/search?q=...` for a search without a location; `POST /api/v1/search` with a JSON body (`Content-Type: application/json`, at most 4,096 bytes) for one with a location. A location is never accepted in a URL: a `GET` with `lat`, `lon` or `radius_km` (or `latitude`, `longitude`, `lng`, `long`, `radius`, in any case) gets a 422 `location_in_url`. That keeps a visitor's location out of URLs, request logs and the CDN cache (decision 6.3).

| Field | |
|---|---|
| `q` | Required. 1 to 200 characters after trimming; control characters count as spaces. A trailing "in/near/around/at &lt;place&gt;", optionally followed by the state ("pizza in boston, ma"), picks the city, or searches around a neighborhood or square ("pizza in the north end") or a T stop ("coffee near park street station"); "near me" and the other phrases in `config/query_words.json` ask for a location; words like vegan, wifi or patio count as wanted attributes. Full-text matching uses the first 16 distinct words that aren't stopwords. |
| `city` | Optional. A city slug from `GET /cities` (now only `boston`), in any case. |
| `has` | Optional. Only places listed with every one of these features (decision F.30): `delivery`, `gluten_free`, `outdoor_seating`, `takeout`, `vegan`, `vegetarian`, `wheelchair`, `wifi`. In a `GET` comma-separated (`has=outdoor_seating,wifi`; sorted, as the site writes them, they share one cached answer), in a `POST` a list (`["wifi"]`). Vegan places count as vegetarian, and `wheelchair` only when it is "yes". Another name gets a 422. |
| `open` | Optional. Only `now`: only places listed as open for the whole of the current quarter hour, by Boston's clock (decision F.36). A place whose hours aren't known is left out. Any other value gets a 422. |
| `lat`, `lon` | POST only, optional, together. Decimal degrees, -90 to 90 and -180 to 180. Places past 5 km rank lower. A neighborhood named in `q` takes the location's place for ranking. |
| `radius_km` | POST only, optional, needs `lat` and `lon`. 0.5 to 50: only places within this distance of the location are searched, measured from the location even when `q` names an area. |
| `prefer` | POST only, optional, needs `lat` and `lon`. `balanced` or `closest`: how much being close to the location counts beside the best match (decision F.39). `balanced` weighs distance more, `closest` as much as relevance; both add the best matches near the location to the ones ranked, count distance from the nearest match on (`scoreParts.distance` is 1 there and falls sooner than usual), and leave out places that match much less well than the best one and lack a word of `q`. Without it, the usual ranking. It does nothing when `q` names an area or the location is outside the covered area. Any other value gets a 422. |
| `limit` | Optional. 1 to 50 results, default 20. |
| `offset` | Optional. Results to skip, 0 or more; `offset + limit` is at most 100. |

In a `GET`, a blank field (`city=`) counts as absent, and a parameter that isn't in this table, or one given twice, gets a 422 `validation_failed`: each search has one URL in the CDN cache. In a `POST`, numbers are JSON numbers, `null` counts as absent, the body must be UTF-8, and other fields are ignored.

```bash
curl "http://localhost:3000/api/v1/search?q=pizza+in+the+north+end&limit=2"
curl -X POST http://localhost:3000/api/v1/search -H 'content-type: application/json' \
  -d '{"q": "coffee with wifi", "lat": 42.3601, "lon": -71.0589, "radius_km": 1, "limit": 2}'
```

The first answer, run against the local index on 2026-12-09, trimmed to one result and one snippet:

```json
{
  "query": "pizza in the north end",
  "parsed": { "matchText": "pizza", "city": "boston", "area": "north end", "station": null, "attributes": [], "nearMe": false },
  "filters": [],
  "openAt": null,
  "prefer": null,
  "scoring": { "max": 1.5, "distance": true, "features": false },
  "results": [
    {
      "placeId": 22146,
      "score": 1.3813929313929314,
      "scoreParts": { "relevance": 0.8813929313929314, "distance": 1, "rating": 0, "attributes": 0 },
      "distanceKm": 0.2920831700180991,
      "evidence": [
        {
          "chunkId": 22803,
          "text": "Ernesto's Pizza. Pizza restaurant, restaurant, pizza. 69 Salem St, Boston.",
          "highlights": [[10, 15], [17, 22], [47, 52]],
          "attribution": null
        }
      ],
      "key": "overture:db2019dc-7ba4-40dd-8a11-8275ac8b0735",
      "name": "Ernesto's Pizza",
      "categories": ["pizza_restaurant", "restaurant", "pizza"],
      "address": "69 Salem St, Boston",
      "lat": 42.36338806152344,
      "lon": -71.05588150024414,
      "attributes": [],
      "missing": {},
      "hours": null,
      "sources": ["osm", "overture"]
    }
  ],
  "total": 100,
  "hints": [],
  "indexVersion": 3,
  "embedModel": "minilm",
  "dataAsOf": { "osm": "2026-12-08", "overture": "2026-11-18", "wikivoyage": "2026-12-07" },
  "supportedCities": [{ "slug": "boston", "name": "Boston" }]
}
```

- `query`: the search as asked (trimmed). `parsed`: what was understood: the text matched, the city, the neighborhood, square or T stop searched around (`area`, or null; for a stop, `station` also has its `name` and `lines`, each with a `name` and a `color`, and is null otherwise), the attributes asked for, and whether "near me" was said.
- `filters`: the features asked for with `has`, sorted, each once; empty without it. They choose the places and aren't part of the score. Features named in `q` are in `parsed.attributes` instead, and only raise the places that have them.
- `scoring`: how this search's scores compare (decision F.24). `max` is the best score a place could get in it: the weight of each part that can be earned (relevance always; distance only with a place to measure from, which `distance` says; attributes only when the query asks for some, which `features` says; the rating only while its weight is above 0). Every result's `score` is at most `max`, so `score / max` puts a result on a 0 to 1 scale that keeps the results' order; the site shows it as Relevance out of 100 (here 1.381 / 1.5, Relevance 92). It compares places within one search, and isn't a probability that a place is good.
- `results`: the page asked for. Each has its place `key` (stable across data refreshes; use it for `/places/{key}`), `name`, `categories`, `address`, `lat`, `lon`, `attributes` (the place's attributes that are true, such as `takeout` or `wifi`, sorted; `wheelchair` counts when it is "yes"), `missing` and `sources`, its `score` and `scoreParts` (relevance, distance, rating, attributes, each 0 to 1), and up to two `evidence` snippets with `highlights` (start and end offsets into the text, in UTF-16 code units as JavaScript counts them: `text.slice(start, end)`; a Python client converts, since an emoji counts as two). `distanceKm` is from the named area's center, else from the location, and is left out when there is neither. `placeId` changes with every index version. `voteToken` is what a vote on that result sends back (see [Feedback](#feedback)). `missing` has each attribute the query asked for that the place doesn't have, and why (decision F.28): `"no"` (its data says it doesn't), `"limited"` (only in part: `wheelchair` "limited") or `"unknown"` (its data has nothing the site can use, which isn't a no; one its name, kinds or texts name is left out); it is `{}` when the query asked for none or the place has them all. `visitorRating` is the place's visitor rating summary as of the answer (see [Ratings](#ratings)), or null when it couldn't be read; a cached `GET` answer's may be up to an hour old. `hours` is when the place is open (decision F.35): a list of `[start, end)` pairs in minutes of the week, counted from Monday 00:00 by Boston's clock, sorted and apart (`[[480, 1020]]` is Monday 8:00 to 17:00); `[]` means it never opens, and null that its hours aren't known, which isn't "closed". Sunday's hours past midnight are two pairs, one at each end of the week. They are the usual hours: a holiday's may differ.
- `openAt`: with `open=now`, the quarter hour the places are listed as open for, as the minute of the week it starts at (Monday 00:00 is 0; a `GET` answer from the CDN can be up to a minute old); null without it.
- `prefer`: the `prefer` the places were ranked with; null without it, and when it did nothing.
- `total`: how many places were ranked, at most 100; page through them with `offset`.
- `notice`, only when there are no results: `{code, message}` with code `city_not_covered` (the query names a place outside the covered cities), `empty_query` (nothing to search for) or `no_matches`. The message can be shown as it is.
- `hints`: `lexical_only` (keyword matching only: the day's budget of full searches is spent, or embedding the query or the vector search failed), `location_needed` ("near me" with no location), `location_outside_city` (the location is outside every covered city, so the default city was searched, or `prefer` did nothing) or `loose_matches` (no word of the query matched any place, so every result came from meaning alone and may be only loosely related).
- `indexVersion`, `embedModel`, `dataAsOf` (the newest record date per source) and `supportedCities`.

For "tacos in san francisco" the answer has no results and `"notice": {"code": "city_not_covered", "message": "\"san francisco\" isn't covered yet. Search covers the Boston area: Boston and parts of the towns around it."}`, with status 200. A radius search from a location outside the covered area answers `no_matches` with a message saying so, and the hint `location_outside_city`.

## Places

`GET /api/v1/places/{key}`, for example `/api/v1/places/osm:node/123`. Keys may hold `/`, which needs no encoding; encode `#`, spaces and other reserved characters (`/api/v1/places/wikivoyage:Boston/Charlestown%23Navy%20Yard%20Bistro`). A key that a data refresh merged into another place answers 308 with `Location` set to that place's path. A key with accents is found whether the client sends it composed or decomposed ("é" or "e" + a combining accent; every key is stored composed, NFC). An unknown key is 404 `not_found`.

The answer has the place's `key`, `name`, `categories`, `address`, `city`, `region`, `country`, `lat`, `lon`, `attributes`, `rating`, `ratingCount` (from the data sources, which have none yet, so both are null), `website`, `phone`, `hours` (as in a search result), `openingHours` (OpenStreetMap's own text for them, or null; it may be there when `hours` is null, if the site couldn't read it), `dataAsOf` and `osm` (its OpenStreetMap record, such as `"node/123"`, or null); its `sources` (each `id`, `name`, `license`, `attribution` and `url`); up to 20 `evidence` texts (`chunkId`, `kind`, `text`, `attribution`), descriptions first, then reviews, then the generated profile; `indexVersion`; and `visitorRating`, the bostonbites visitors' ratings as of the answer (see [Ratings](#ratings)).

For `/api/v1/places/overture:db2019dc-7ba4-40dd-8a11-8275ac8b0735`, run against the local index on 2026-12-15 (`Cache-Control: public, s-maxage=3600`):

```json
{
  "key": "overture:db2019dc-7ba4-40dd-8a11-8275ac8b0735",
  "name": "Ernesto's Pizza",
  "categories": ["pizza_restaurant", "restaurant", "pizza"],
  "address": "69 Salem St, Boston",
  "city": "Boston",
  "region": null,
  "country": null,
  "lat": 42.36338806152344,
  "lon": -71.05588150024414,
  "attributes": {},
  "rating": null,
  "ratingCount": null,
  "website": "http://www.ernestosnorthend.com",
  "phone": "+16175231373",
  "hours": null,
  "openingHours": null,
  "dataAsOf": "2026-11-18",
  "osm": "node/7039659062",
  "sources": [
    { "id": "osm", "name": "OpenStreetMap", "license": "ODbL-1.0", "attribution": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright" },
    { "id": "overture", "name": "Overture Maps Places", "license": "CDLA-Permissive-2.0, Apache-2.0 or CC0-1.0, depending on the upstream source", "attribution": "Overture Maps Foundation, overturemaps.org", "url": "https://docs.overturemaps.org/attribution/" }
  ],
  "evidence": [
    { "chunkId": 47577, "kind": "profile", "text": "Ernesto's Pizza. Pizza restaurant, restaurant, pizza. 69 Salem St, Boston.", "attribution": null }
  ],
  "indexVersion": 6,
  "visitorRating": { "count": 0, "average": null }
}
```

`region` and `country` are null in index versions built before 2026-12-15; later builds fill them from the city ("Massachusetts", "US"; decision F.8).

### Several places at once

`POST /api/v1/places` with `{"keys": ["<place key>", ...]}` (1 to 30, each once; repeats count once) answers `{"places": [...], "missing": [...]}`, never cached. It is what a shared list opens with (decision F.27). `places` has each place once, in the order asked: `key`, `name`, `categories`, `address`, `hours` (as in a search result) and `visitorRating`. A key that was merged into another place gives that place, with its own key. `missing` has the keys that name no place of the live index. It's a `POST` though it only reads, because the keys are someone's list and a URL would put them in the request log; other methods get 405. Nothing about the request is stored.

## Cities, health and metrics

- `GET /api/v1/cities`: `{"cities": [...]}`, each with `slug`, `name`, `coverage` (what search covers, to show as it is: "the Boston area: Boston and parts of the towns around it", since the city's box takes in parts of Cambridge, Somerville, Brookline, Quincy and other towns), `region`, `country`, `center` (`lat`, `lon`), `bbox` (`minLon`, `minLat`, `maxLon`, `maxLat`) and `dataAsOf`.
- `GET /api/v1/health`: `{"status": "ok"}` whenever the app answers. It never touches the database, so an uptime monitor pinging it doesn't keep the free database awake (decision C.7).
- `GET /api/v1/health?db=1`: `{"status": "ok", "db": "ok", "indexVersion": 3, "dataAsOf": {...}, "embedModel": "minilm", "search": "hybrid", "searchBudget": {"day": "2026-12-11", "used": 40, "limit": 100}, "searchBudgetYesterday": {"day": "2026-12-10", "used": 12, "limit": 100}}`; 503 while the database is unreachable or no index version is live. `search` is `"keyword_only"` when the live version's embedding model isn't configured or isn't in this deployment, so every search falls back to keyword matches (still 200: the database is up). `searchBudget` is the day's searches (UTC) against the budget of full ones: past `limit`, search is keyword-only until midnight UTC, and searches keep counting. It is `null` when the count can't be read. `searchBudgetYesterday` is the same for the previous UTC day, so the health check can catch a flood that came after a day's last run. The eval server waits on this one.
- `GET /api/v1/metrics`: the file `engine eval run` writes on the real query set (`web/data/metrics.json`). `{"status": "pending"}` until the first run; then `{"status": "ready", "splits": {"dev": ..., "test": ...}}`, each split with `createdAt`, `gitSha`, `indexVersion`, `queries` (how many were scored), `baseline` and `systems`: each system's nDCG@10, MRR@10, P@5, Recall@50 and judged@10 as `{mean, ciLow, ciHigh, n}` (95% bootstrap intervals; null where there is no value). Each split also has `byIntent`, one row per intent (cuisine, attribute, vibe, dish, location, combined, in that order) as `{intent, queries, systems: {<system>: mean nDCG@10 or null}}`, where `queries` counts that intent's scored queries and null means none; and `worst`, the hybrid system's five lowest nDCG@10 queries (ties by query id) as `{queryId, text, ndcg10}`, the same list the eval report prints. It never touches the database, and changes only with a deploy.

The local answers on 2026-12-15:

```bash
curl http://localhost:3000/api/v1/cities
```

```json
{
  "cities": [
    {
      "slug": "boston",
      "name": "Boston",
      "coverage": "the Boston area: Boston and parts of the towns around it",
      "region": "Massachusetts",
      "country": "US",
      "center": { "lat": 42.3588336, "lon": -71.0578303 },
      "bbox": { "minLon": -71.1912442, "minLat": 42.2279149, "maxLon": -70.8044881, "maxLat": 42.3969775 },
      "dataAsOf": { "osm": "2026-12-08", "overture": "2026-11-18", "wikivoyage": "2026-12-07" }
    }
  ]
}
```

```bash
curl "http://localhost:3000/api/v1/health?db=1"
```

```json
{
  "status": "ok",
  "db": "ok",
  "indexVersion": 6,
  "dataAsOf": { "osm": "2026-12-08", "overture": "2026-11-18", "wikivoyage": "2026-12-07" },
  "embedModel": "minilm",
  "search": "hybrid",
  "searchBudget": { "day": "2026-12-15", "used": 0, "limit": 100 },
  "searchBudgetYesterday": { "day": "2026-12-14", "used": 0, "limit": 100 }
}
```

`/api/v1/health` answers `{"status": "ok"}`, and `/api/v1/metrics` answers `{"status": "pending"}` until the first eval run.

## Feedback

`POST /api/v1/feedback` with `{"q": "<the search>", "place": "<place key>", "vote": "up" | "down", "token": "<voteToken>"}` answers 204. `q` is the search answer's `query` (the trimmed text), and `token` is the `voteToken` that answer gave the place, so a vote always pairs a query with a place that query returned; any other pair gets 422 `validation_failed` (decision C.8). Only the query, the place key, the vote and the time are stored: no location, IP address, cookie or token, and other fields are ignored. The same vote again within 24 hours answers 204 but is stored once; an opposite vote is stored. A key a data refresh merged into another place counts for that place; a key that isn't a place of the live index gets 422 `unknown_place`. Production needs `FEEDBACK_SECRET` set (it signs the tokens; see `.env.example`); without it feedback answers 503 `feedback_off`. Once 500 votes have come in during the last 24 hours, or 50,000 are stored, more get 503 `feedback_full`: a burst costs a day of feedback, and the free database can't fill up. The owner can delete votes with SQL to make room. Votes are raw material for future labels; the owner still grades every label. A stored query is visitor text: escape it wherever it is shown.

```bash
curl -X POST http://localhost:3000/api/v1/feedback -H 'content-type: application/json' \
  -d '{"q": "pizza in the north end", "place": "overture:db2019dc-7ba4-40dd-8a11-8275ac8b0735", "vote": "up", "token": "<the voteToken from that search>"}'
```

A vote that counts answers 204 with no body. With a token that search didn't give, the local answer on 2026-12-15 was 422:

```json
{ "error": { "code": "validation_failed", "message": "token: send the voteToken that this place's search result carried, with that search's query" } }
```

## Ratings

Visitor ratings (decision F.25): 1 to 5 stars on a place, from anyone, with no account. Only the place's key and its sources' keys, the stars and the time are stored: no location, IP address, cookie or user agent, and other fields are ignored. So ratings aren't verified, and one person can rate a place more than once; daily limits bound that.

`POST /api/v1/ratings` with `{"place": "<place key>", "stars": 4}` answers 200 `{"place": "<the place's key>", "visitorRating": {"count": 12, "average": 4.25}}`, never cached; `visitorRating` is null when the new summary couldn't be read, and the rating is saved all the same. `stars` is a whole number from 1 to 5; anything else gets 422 `validation_failed`. A key a data refresh merged into another place counts for that place, and the answer gives that place's key; a key that isn't a place of the live index gets 422 `unknown_place`. Once 300 ratings have come in during the last 24 hours, or 10 on that place, or 100,000 are stored, more get 503 `ratings_full` (`config/usage.json`). A rating expires the place's summary on the server that took it, so there its page and search pages listing it show the new count on their next view; the site's other servers show it within about a minute (they keep summaries a minute, at most five).

There is no `GET` for summaries: they come with each place (`/places/{key}`) and each search result. A `GET` naming the places near a visitor would put a sign of their location in a URL (decision 6.3). A place's summary counts the ratings that share any key with it (its own or one of its sources'), so it keeps them across data refreshes while one of the sources it had when rated remains. `average` is null when nobody has rated the place; the site shows an average only from 3 ratings.

Ratings never change the ranking: their weight in `config/weights.json` is 0.

## Errors

Every error the API's handlers send is `{"error": {"code": "...", "message": "..."}}` with `Cache-Control: no-store`. The message is written to be shown; it never quotes a location. That includes a path with no endpoint (404 `not_found`), a method an endpoint doesn't take (405 `method_not_allowed`) and a path that isn't valid URL encoding (400 `bad_request`), which Next.js would otherwise answer with its own HTML or an empty body (decision C.9).

For example, `GET /api/v1/nope` answers 404 `{"error": {"code": "not_found", "message": "No such API endpoint. See docs/API.md."}}`, and `PUT /api/v1/search` answers 405 `{"error": {"code": "method_not_allowed", "message": "This endpoint takes GET, HEAD, POST."}}` with `Allow: GET, HEAD, POST`.

| Status | Code | When |
|---|---|---|
| 400 | `bad_request` | A POST body that isn't JSON, isn't UTF-8, is over 4,096 bytes, or isn't sent as `application/json`; a path that isn't valid URL encoding (`%ZZ`) |
| 404 | `not_found` | No place has that key, or no endpoint has that path |
| 405 | `method_not_allowed` | A method the endpoint doesn't take (`DELETE /search`); `Allow` lists the ones it does |
| 422 | `validation_failed` | A field is missing, of the wrong type or out of range; the message names it (`limit: ...`, `lat and lon go together`). Also an unknown or repeated URL parameter on a `GET` (search, places, `/cities`, `/health`, `/metrics`), and a vote whose `token` doesn't match its `q` and `place` |
| 422 | `location_in_url` | A `GET /search` with a non-blank `lat`, `lon` or `radius_km` (any of its values) |
| 422 | `unknown_place` | Feedback or a rating on a key that isn't a place of the live index |
| 500 | `internal` | Anything unexpected; details go to the server log only |
| 503 | `db_unavailable` | The database can't be reached or is too busy (the free tier sleeps); comes with `Retry-After: 30` |
| 503 | `index_not_ready` | No index version is live yet |
| 503 | `feedback_full` | 500 votes came in during the last 24 hours, or the table holds 50,000 |
| 503 | `feedback_off` | Production without `FEEDBACK_SECRET` |
| 503 | `ratings_full` | 300 ratings came in during the last 24 hours, or 10 on that place, or the table holds 100,000 |

A 429 comes from Vercel's firewall rate limit, with Vercel's own body rather than this shape. Its one rule counts requests per IP address on every path, pages included, except the files the CDN serves without the app (`/_next/static/` and the map worker; decisions 6.4 and 9.2).

## Caching

Only Vercel's CDN caches (`s-maxage`); browsers revalidate. Successful `GET /search` answers are kept for an hour (`public, s-maxage=3600`), and answers that fell back to keyword matching (`lexical_only`: the day's search budget is spent, or the model couldn't run) for 5 minutes (`public, s-maxage=300`), so full search is back soon after midnight UTC or a fix. Answers for places open now (`open=now`) are kept for a minute. Place pages are kept for an hour, `/cities` and `/metrics` for a day. Never cached: any `POST`, any error, `/health` (with or without `db=1`), redirects, and answers in eval mode. Vercel's docs say CDN cache times are best-effort.

## Privacy

- A location is used for its one request. It only ever arrives in a POST body. It is never put in a URL, a redirect, a log line, a cache or the database. Distances are worked out in the app; a radius search asks the database for places in a box rounded out to 0.01° (about 1 km), never the exact point, and stores nothing.
- The API logs nothing about a search. A 500, a `db_unavailable` or a search that fell back to keywords (`lexical_only`) logs one line: the error's name and message, or for a database error its SQLSTATE only, since the message could quote a value.
- Vercel keeps its own request log for an hour on the free plan, with each request's path, its search parameters and the browser name (decision 6.2). So a search's words are there for an hour; a location is not, unless a client puts one in a URL, which the API refuses.
- Saved places are kept in the visitor's browser and never sent (decision F.26). A shared list is in its link after the `#`, which browsers don't send; opening one sends its keys in a `POST` body.
- Nothing about searches is stored in the database, except the feedback a visitor chooses to send. A rating stores the place, the stars and the time, nothing about the person. Search answers carry their results' ratings, so a list shown with a location never needs a second request naming the places in it.

## Eval mode

With `EVAL_MODE=1` (the eval harness's own server only), search also takes `mode` (`lexical`, `dense` or `hybrid`), `weights` (an object in a POST body, JSON text in a GET, overriding `config/weights.json`) and `indexVersion` (a live, building or experiment version id). Without it they are refused in a `GET` (unknown parameters) and ignored in a `POST` body. Eval-mode answers are never cached.

## Attribution

Evidence from Wikivoyage comes with `attribution` (the article URL, its license, CC BY-SA 4.0, and `licenseUrl`), which must be shown with the text. Place data is from Overture Maps and OpenStreetMap; see [DATA_SOURCES.md](DATA_SOURCES.md).

Place listings come from Overture Maps Places, whose upstream providers keep their own licenses: CDLA-Permissive-2.0 for most, CC0-1.0 for AllThePlaces, and Apache-2.0 for Foursquare (see [Overture's attribution page](https://docs.overturemaps.org/attribution/)).

**Foursquare.** Some listings include data from Foursquare's Open Source Places, under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) and its [NOTICE](https://opensource.foursquare.com/places-notice-txt/). Overture transformed the data to its schema. This API changes it further: it keeps only food and drink places inside each city's box with an Overture confidence of 0.5 or more, merges a place with OpenStreetMap and Wikivoyage records within 50 m that have a matching name, and builds the categories, addresses and profile text it serves from the merged record.

Foursquare's NOTICE, as published at https://opensource.foursquare.com/places-notice-txt/ (copied 2026-12-15):

```text
Foursquare OS Places Notice
© 2026 Foursquare Labs, Inc. All rights reserved.

The Foursquare OS Places dataset (the “Data”) is licensed under the Apache License, Version 2.0 (the “License”). You may not use, modify, or distribute the Data except in compliance with the License.

As set forth more fully in the License, if you use, modify, or distribute the Data, you must:
– provide recipients with a copy of the License.
– if applicable, include prominent notices to the extent you’ve changed the Data.
– preserve attribution to Foursquare, including preserving the full content of this NOTICE.txt file.

To ensure appropriate attribution to Foursquare, we recommend the following:
– if using/distributing the Data in flat file form as-is or after making changes/modifications: include this NOTICE.txt file, which may be modified to include an additional notice of your changes/modifications, if any.
– if using/distributing the Data in API form as-is or after making changes/modifications: include a copy of the content from this NOTICE.txt file prominently in your developer documentation for such API, which may be modified to include an additional notice of your changes/modifications, if any.

You may obtain a copy of the License at: http://www.apache.org/licenses/LICENSE-2.0. Unless required by applicable law or agreed to in writing, the Data distributed under the License is distributed on an “AS IS” BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

See the License for the specific language governing permissions and limitations under the License.

We also encourage you to join our Placemaker community where you can contribute and provide suggestions to improve the accuracy of the Data for future releases for yourself and others.
```
