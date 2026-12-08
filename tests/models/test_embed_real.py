"""Tests against the real ONNX models. Skipped until `engine models fetch` has run."""

import json
from pathlib import Path

import numpy as np
import pytest

from engine.config import load_data_dir, load_json_config
from engine.index.embed import Embedder, model_spec

FIXTURE = Path(__file__).parents[1] / "fixtures" / "embeddings" / "minilm.json"
MODEL_KEYS = [m["key"] for m in load_json_config("models")["models"]]

pytestmark = pytest.mark.model


def downloaded(key: str) -> bool:
    from huggingface_hub import try_to_load_from_cache

    spec = model_spec(key)
    return all(
        isinstance(
            try_to_load_from_cache(
                spec["repo"], name, cache_dir=load_data_dir() / "models", revision=spec["revision"]
            ),
            str,
        )
        for name in spec["files"]
    )


def load(key: str) -> Embedder:
    if not downloaded(key):
        pytest.skip(f"model {key} not downloaded; run: uv run engine models fetch {key}")
    return Embedder(key, load_data_dir() / "models")


def test_minilm_matches_fixture():
    saved = json.loads(FIXTURE.read_text())
    assert saved["revision"] == model_spec("minilm")["revision"]
    vectors = load("minilm").embed_documents(saved["sentences"])
    cosines = (vectors * np.array(saved["vectors"], dtype=np.float32)).sum(axis=1)
    assert cosines.min() >= 0.9999


@pytest.mark.parametrize("key", MODEL_KEYS)
def test_model_ranks_related_text_higher(key):
    model = load(key)
    (query,) = model.embed_queries(["cafe with free wifi"])
    related, unrelated = model.embed_documents(
        ["coffee shop with internet access", "car repair shop"]
    )
    assert query @ related > query @ unrelated
    assert np.linalg.norm(related) == pytest.approx(1.0, abs=1e-5)
    assert model.dim == len(query) == 384
