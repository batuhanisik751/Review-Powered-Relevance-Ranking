# Test fixtures

Small slices of real source data, so the adapters are tested against what the
sources actually send. Each keeps its source's license.

| Path | What it is | Source and license |
|---|---|---|
| `overture/places.parquet`, `overture/manifest.json` | 49 Boston food-and-drink rows from the Overture Places 2026-11-18.0 release: 42 usable, 5 permanently closed, 1 below the confidence cut-off, and 1 whose name was removed on purpose to test that skip. The manifest is the real fetch's manifest, so its `rows` counts the full fetch. | Overture Maps Foundation, overturemaps.org. CDLA-Permissive-2.0, Apache-2.0 or CC0-1.0 depending on the upstream source; see https://docs.overturemaps.org/attribution/ |
