from types import SimpleNamespace

import numpy as np
import pytest
from tokenizers import Tokenizer
from tokenizers.models import WordLevel
from tokenizers.pre_tokenizers import Whitespace
from tokenizers.processors import TemplateProcessing

from engine.config import ConfigError
from engine.index.embed import Embedder, model_spec

VOCAB = {"[PAD]": 0, "[UNK]": 1, "[CLS]": 2, "[SEP]": 3, "cafe": 4, "wifi": 5, "free": 6}
DIM = 384


def tiny_tokenizer() -> Tokenizer:
    tokenizer = Tokenizer(WordLevel(VOCAB, unk_token="[UNK]"))
    tokenizer.pre_tokenizer = Whitespace()
    tokenizer.post_processor = TemplateProcessing(
        single="[CLS] $A [SEP]", special_tokens=[("[CLS]", 2), ("[SEP]", 3)]
    )
    tokenizer.enable_padding(pad_id=0, pad_token="[PAD]")
    return tokenizer


class FakeSession:
    """Hidden state of a token = its id in every dimension; padding is huge,
    so pooling that counts padding shows up at once."""

    def __init__(self, inputs=("input_ids", "attention_mask", "token_type_ids")):
        self._inputs = inputs
        self.fed = []

    def get_inputs(self):
        return [SimpleNamespace(name=n) for n in self._inputs]

    def get_outputs(self):
        return [
            SimpleNamespace(name="sentence_embedding"),
            SimpleNamespace(name="last_hidden_state"),
        ]

    def run(self, outputs, feeds):
        assert outputs == ["last_hidden_state"]
        self.fed.append(feeds)
        ids = feeds["input_ids"].astype(np.float32)
        hidden = np.repeat(ids[..., None], DIM, axis=2)
        hidden[feeds["input_ids"] == 0] = 1e6
        return [hidden]


def embedder(key, session=None):
    return Embedder(
        key, models_dir=None, session=session or FakeSession(), tokenizer=tiny_tokenizer()
    )


def raw_vectors(key, texts, session=None):
    e = embedder(key, session)
    e.spec = {**e.spec, "normalize": False}
    return e.embed_documents(texts)


def test_mean_pooling_ignores_padding():
    # "cafe" -> [CLS] cafe [SEP] = ids 2, 4, 3; padded to the longer text's length.
    vectors = raw_vectors("minilm", ["cafe", "free wifi cafe"])
    assert vectors.shape == (2, DIM)
    assert vectors.dtype == np.float32
    assert vectors[0][0] == pytest.approx((2 + 4 + 3) / 3)
    assert vectors[1][0] == pytest.approx((2 + 6 + 5 + 4 + 3) / 5)


def test_cls_pooling_takes_first_token():
    vectors = raw_vectors("arctic-s", ["cafe", "free wifi cafe"])
    assert vectors[:, 0].tolist() == [2.0, 2.0]


def test_vectors_are_normalized():
    vectors = embedder("minilm").embed_documents(["cafe", "free wifi", "cafe cafe cafe"])
    assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-6)


def test_query_prefix_only_on_queries():
    e = embedder("arctic-s")
    prefix = model_spec("arctic-s")["query_prefix"]
    assert prefix.startswith("Represent this sentence")
    e.embed_documents(["cafe"])
    e.embed_queries(["cafe"])
    doc_ids, query_ids = (f["input_ids"][0].tolist() for f in e.session.fed)
    assert doc_ids == [2, 4, 3]
    # The prefix words aren't in the tiny vocab: they arrive as [UNK] tokens before "cafe".
    assert query_ids[0] == 2 and query_ids[-2:] == [4, 3]
    assert len(query_ids) == 3 + len(prefix.split()) + prefix.count(":")
    assert embedder("minilm").spec["query_prefix"] == ""


def test_inputs_follow_the_model():
    session = FakeSession(inputs=("input_ids", "attention_mask"))
    embedder("granite-small", session).embed_documents(["cafe"])
    assert set(session.fed[0]) == {"input_ids", "attention_mask"}


def test_count_tokens_is_not_truncated():
    e = embedder("minilm")
    e.max_tokens = 4
    e.tokenizer.enable_truncation(max_length=4)
    assert e.count_tokens("cafe " * 10) == 12
    assert e.counter.padding is None


def test_batches_of_32():
    session = FakeSession()
    vectors = embedder("minilm", session).embed_documents(["cafe"] * 70)
    assert [f["input_ids"].shape[0] for f in session.fed] == [32, 32, 6]
    assert vectors.shape == (70, DIM)


def test_unknown_model_is_a_config_error():
    with pytest.raises(ConfigError, match="unknown model 'nope'"):
        model_spec("nope")
