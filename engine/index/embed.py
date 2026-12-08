"""Text embeddings with ONNX models pinned in config/models.json (DATA_SOURCES.md section 7).

Python and the site load the same ONNX files from the same Hugging Face revision,
so a query embedded in the browser lands in the same space as the indexed text.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from pathlib import Path

import numpy as np

from engine.config import ConfigError, load_json_config

BATCH_SIZE = 32


def model_spec(key: str) -> dict:
    models = load_json_config("models")["models"]
    for spec in models:
        if spec["key"] == key:
            return spec
    known = ", ".join(m["key"] for m in models)
    raise ConfigError(f"unknown model {key!r}; known models: {known}")


def fetch_model(key: str, models_dir: Path) -> Path:
    """Download the model's pinned files (once) and return the folder that holds them."""
    from huggingface_hub import hf_hub_download, try_to_load_from_cache

    spec = model_spec(key)
    folder = None
    for name in spec["files"]:
        cached = try_to_load_from_cache(
            spec["repo"], name, cache_dir=models_dir, revision=spec["revision"]
        )
        path = (
            cached
            if isinstance(cached, str)
            else hf_hub_download(
                spec["repo"],
                name,
                revision=spec["revision"],
                cache_dir=models_dir,
                token=False,  # anonymous: never send a token from the environment
            )
        )
        root = Path(path)
        for _ in Path(name).parts:
            root = root.parent
        folder = root
    assert folder is not None
    return folder


def pool(hidden: np.ndarray, mask: np.ndarray, how: str) -> np.ndarray:
    """(batch, tokens, dim) hidden states to (batch, dim), ignoring padding."""
    if how == "cls":
        return hidden[:, 0]
    if how == "mean":
        weights = mask[..., None].astype(hidden.dtype)
        return (hidden * weights).sum(axis=1) / np.clip(weights.sum(axis=1), 1e-9, None)
    raise ConfigError(f"unknown pooling {how!r} in config/models.json")


def l2_normalize(vectors: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    return vectors / np.clip(norms, 1e-12, None)


class Embedder:
    def __init__(self, model_key: str, models_dir: Path, *, session=None, tokenizer=None) -> None:
        """Load a model from models_dir (fetching it if needed).

        session and tokenizer replace the ONNX session and tokenizer, for tests.
        """
        self.spec = model_spec(model_key)
        self.key = model_key
        self.dim: int = self.spec["dim"]
        self.max_tokens: int = self.spec["max_tokens"]
        if session is None or tokenizer is None:
            folder = fetch_model(model_key, models_dir)
            if session is None:
                import onnxruntime

                session = onnxruntime.InferenceSession(
                    str(folder / "onnx" / "model.onnx"), providers=["CPUExecutionProvider"]
                )
            if tokenizer is None:
                from tokenizers import Tokenizer

                tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
                config = json.loads((folder / "tokenizer_config.json").read_text())
                pad = config.get("pad_token") or "[PAD]"
                pad = pad["content"] if isinstance(pad, dict) else pad
                tokenizer.enable_padding(pad_id=tokenizer.token_to_id(pad), pad_token=pad)
        self.session = session
        self.inputs = {i.name for i in session.get_inputs()}
        outputs = [o.name for o in session.get_outputs()]
        self.output = "last_hidden_state" if "last_hidden_state" in outputs else outputs[0]
        # One tokenizer pads and truncates for the model; a copy counts tokens untruncated.
        self.tokenizer = tokenizer
        self.counter = tokenizer.__class__.from_str(tokenizer.to_str())
        self.counter.no_truncation()
        self.counter.no_padding()
        # Truncation is only a safety net: chunk_text keeps inputs under max_tokens.
        self.tokenizer.enable_truncation(max_length=self.max_tokens)

    def count_tokens(self, text: str) -> int:
        """Tokens the model would see, special tokens included."""
        return len(self.counter.encode(text).ids)

    def _run(self, texts: Sequence[str]) -> np.ndarray:
        out = np.zeros((len(texts), self.dim), dtype=np.float32)
        for start in range(0, len(texts), BATCH_SIZE):
            batch = self.tokenizer.encode_batch(list(texts[start : start + BATCH_SIZE]))
            ids = np.array([e.ids for e in batch], dtype=np.int64)
            mask = np.array([e.attention_mask for e in batch], dtype=np.int64)
            feeds = {"input_ids": ids, "attention_mask": mask}
            if "token_type_ids" in self.inputs:
                feeds["token_type_ids"] = np.array([e.type_ids for e in batch], dtype=np.int64)
            feeds = {k: v for k, v in feeds.items() if k in self.inputs}
            (hidden,) = self.session.run([self.output], feeds)
            vectors = pool(np.asarray(hidden, dtype=np.float32), mask, self.spec["pooling"])
            if self.spec["normalize"]:
                vectors = l2_normalize(vectors)
            out[start : start + len(batch)] = vectors
        return out

    def embed_documents(self, texts: Sequence[str]) -> np.ndarray:
        return self._run(texts)

    def embed_queries(self, texts: Sequence[str]) -> np.ndarray:
        prefix = self.spec["query_prefix"]
        return self._run([prefix + t for t in texts])
