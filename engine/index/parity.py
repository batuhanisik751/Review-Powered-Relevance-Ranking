"""Writes tests/fixtures/embeddings/parity-<model>.json: a model's query vectors for
parity_strings.json. The web app's embedQuery must reproduce them (web/lib/embed.test.ts),
so the index and the search query use the same model.

Run: uv run python -m engine.index.parity [--model <key>]   (default: the default model)
"""

import argparse
import json
from pathlib import Path

from engine.config import load_data_dir, load_json_config
from engine.index.embed import Embedder, model_spec

FIXTURES = Path(__file__).parents[2] / "tests" / "fixtures" / "embeddings"
STRINGS = FIXTURES / "parity_strings.json"


def output_path(key: str) -> Path:
    return FIXTURES / f"parity-{key}.json"


def build(embedder: Embedder, strings: list[str]) -> dict:
    vectors = embedder.embed_queries(strings)
    return {
        "model": embedder.key,
        "revision": model_spec(embedder.key)["revision"],
        "strings": strings,
        "vectors": [[round(float(x), 6) for x in v] for v in vectors],
    }


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", help="model key from config/models.json")
    key = parser.parse_args(argv).model or load_json_config("models")["default"]
    model_spec(key)  # an unknown key fails here, before the model loads
    strings = json.loads(STRINGS.read_text())
    data = build(Embedder(key, load_data_dir() / "models"), strings)
    out = output_path(key)
    out.write_text(json.dumps(data) + "\n")
    print(f"wrote {out} ({len(strings)} vectors, model {key})")


if __name__ == "__main__":
    main()
