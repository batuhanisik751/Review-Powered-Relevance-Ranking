"""Writes tests/fixtures/embeddings/parity.json: the default model's query vectors for
parity_strings.json. The web app's embedQuery must reproduce them (web/lib/embed.test.ts),
so the index and the search query use the same model.

Run: uv run python -m engine.index.parity
"""

import json
from pathlib import Path

from engine.config import load_data_dir, load_json_config
from engine.index.embed import Embedder, model_spec

FIXTURES = Path(__file__).parents[2] / "tests" / "fixtures" / "embeddings"
STRINGS = FIXTURES / "parity_strings.json"
OUTPUT = FIXTURES / "parity.json"


def build(embedder: Embedder, strings: list[str]) -> dict:
    vectors = embedder.embed_queries(strings)
    return {
        "model": embedder.key,
        "revision": model_spec(embedder.key)["revision"],
        "strings": strings,
        "vectors": [[round(float(x), 6) for x in v] for v in vectors],
    }


def main() -> None:
    key = load_json_config("models")["default"]
    strings = json.loads(STRINGS.read_text())
    data = build(Embedder(key, load_data_dir() / "models"), strings)
    OUTPUT.write_text(json.dumps(data) + "\n")
    print(f"wrote {OUTPUT} ({len(strings)} vectors, model {key})")


if __name__ == "__main__":
    main()
