"""The parity fixtures still match the Python embedder. The web test checks the
TypeScript embedder against the same files, so together they pin both sides to one model."""

import json

import numpy as np
import pytest

from engine.index.parity import FIXTURES, STRINGS, output_path
from tests.models.test_embed_real import MODEL_KEYS, load

pytestmark = pytest.mark.model
SAVED = sorted(FIXTURES.glob("parity-*.json"))


def test_default_model_has_a_parity_fixture():
    from engine.config import load_json_config

    assert output_path(load_json_config("models")["default"]) in SAVED


@pytest.mark.parametrize("path", SAVED, ids=lambda p: p.stem)
def test_parity_fixture_matches_embedder(path):
    saved = json.loads(path.read_text())
    assert saved["model"] in MODEL_KEYS and path == output_path(saved["model"])
    assert saved["strings"] == json.loads(STRINGS.read_text())
    embedder = load(saved["model"])
    fresh = embedder.embed_queries(saved["strings"])
    stored = np.array(saved["vectors"], dtype=np.float32)
    cosines = (fresh * stored).sum(axis=1) / np.linalg.norm(stored, axis=1)
    assert cosines.min() >= 0.9999, cosines.argmin()
