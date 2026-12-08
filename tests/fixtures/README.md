# Test fixtures

Small slices of real source data, so the adapters are tested against what the
sources actually send. Each keeps its source's license.

| Path | What it is | Source and license |
|---|---|---|
| `overture/places.parquet`, `overture/manifest.json` | 49 Boston food-and-drink rows from the Overture Places 2026-11-18.0 release: 42 usable, 5 permanently closed, 1 below the confidence cut-off, and 1 whose name was removed on purpose to test that skip. The manifest is the real fetch's manifest, so its `rows` counts the full fetch. | Overture Maps Foundation, overturemaps.org. CDLA-Permissive-2.0, Apache-2.0 or CC0-1.0 depending on the upstream source; see https://docs.overturemaps.org/attribution/ |
| `osm/boston_sample.osm` | 25 objects cut from the Geofabrik Massachusetts extract of 2026-12-08: 14 named food and drink places (2 of them ways, with their corner nodes), 2 without a name, a restaurant outside the Boston bbox and a hairdresser. Public extracts carry no user names, user IDs or changeset IDs. | © OpenStreetMap contributors, ODbL 1.0; see https://www.openstreetmap.org/copyright |
| `wikivoyage/pages.json`, `wikivoyage/manifest.json` | The Eat and Drink sections of two Wikivoyage articles, cut from their full text: [Boston/Roxbury](https://en.wikivoyage.org/w/index.php?oldid=5349067) (revision 5349067) and [Boston/South Boston](https://en.wikivoyage.org/w/index.php?oldid=5395678) (revision 5395678). A third page, `Boston/Fixture edge cases` (revid 1), is made up for this repo: invented listings that cover a typed `{{listing}}`, markup, a missing name, half coordinates, a place outside the bbox and a repeated name. | Wikivoyage contributors, CC BY-SA 4.0; see https://en.wikivoyage.org/wiki/Wikivoyage:Copyleft. The made-up page is the repo's own (MIT). |
| `embeddings/minilm.json` | Vectors of 3 made-up sentences, written by this repo's `Embedder` on 2026-12-08 from the pinned `Xenova/all-MiniLM-L6-v2` files. A regression check: it catches tokenizer, onnxruntime or pooling changes, not a wrong model. | The repo's own (MIT). The model is Apache-2.0. |
