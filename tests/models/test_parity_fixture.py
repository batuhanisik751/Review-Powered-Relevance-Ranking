"""The parity fixture still matches the Python embedder. The web test checks the
TypeScript embedder against the same file, so together they pin both sides to one model."""

import json

import numpy as np
import pytest

from engine.index.parity import OUTPUT, STRINGS
from tests.models.test_embed_real import load

pytestmark = pytest.mark.model


def test_parity_fixture_matches_embedder():
    saved = json.loads(OUTPUT.read_text())
    assert saved["strings"] == json.loads(STRINGS.read_text())
    embedder = load(saved["model"])
    fresh = embedder.embed_queries(saved["strings"])
    stored = np.array(saved["vectors"], dtype=np.float32)
    cosines = (fresh * stored).sum(axis=1) / np.linalg.norm(stored, axis=1)
    assert cosines.min() >= 0.9999, cosines.argmin()
