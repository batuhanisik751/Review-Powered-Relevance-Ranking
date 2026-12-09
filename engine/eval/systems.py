"""The five systems under test, and the run files they produce.

lexical, dense and hybrid go through the real GET /api/v1/search of a server running
with EVAL_MODE=1, so the eval measures the code the site runs. The two 2025 baselines
run in-process from engine/legacy.py. Runs hold place keys, never database row ids.
"""

from __future__ import annotations

import json
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path

from engine.config import REPO_ROOT, load_data_dir, load_json_config
from engine.eval.queries import Query
from engine.legacy import legacy_minilm_location, legacy_tfidf, load_corpus
from engine.sources.base import load_city

API_SYSTEMS = ("lexical", "dense", "hybrid")
LEGACY_SYSTEMS = ("legacy_tfidf", "legacy_minilm_location")
SYSTEMS = LEGACY_SYSTEMS + API_SYSTEMS
RUN_K = 50  # the API's maximum limit; Recall@50 needs 50
EVAL_PORT = 3241
TIMEOUT_S = 60


class EvalSetupError(RuntimeError):
    """The eval can't start: no eval server, a taken port, a server that won't come up."""


class EvalRunError(RuntimeError):
    """A system failed part-way through a run; nothing from the run is saved."""


@dataclass
class Run:
    system: str
    split: str
    created_at: str
    index_version: int
    git_sha: str
    config: dict
    results: dict[str, list[str]]  # query id -> place keys, best first
    latency_ms: dict[str, float] = field(default_factory=dict)  # API systems only


def git_sha() -> str:
    """HEAD's short SHA, with +dirty when the working tree has uncommitted changes."""
    try:
        sha = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        dirty = subprocess.run(
            ["git", "status", "--porcelain", "--untracked-files=no"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"
    return sha + ("+dirty" if dirty else "")


def _split_of(queries: list[Query]) -> str:
    splits = {q.split for q in queries}
    return splits.pop() if len(splits) == 1 else "all"


def _now() -> str:
    """Local time with its UTC offset, so file names carry the local date."""
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _send(url: str, body: dict | None = None) -> tuple[int, dict]:
    """GET url, or POST body to it as JSON; the status and the JSON answer."""
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode()
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        try:
            body = json.loads(exc.read() or b"{}")
        except ValueError:
            body = {}
        return exc.code, body
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        raise EvalSetupError(f"no answer from {url.split('?')[0]}: {exc}") from None


def _search_url(base_url: str, params: dict[str, str] | None = None) -> str:
    url = f"{base_url.rstrip('/')}/api/v1/search"
    return f"{url}?{urllib.parse.urlencode(params)}" if params else url


def search(
    base_url: str, params: dict, location: tuple[float, float] | None = None
) -> tuple[int, dict]:
    """One search, as the site sends it: GET without a location; with one, POST with the
    location in a JSON body, so it never sits in a URL (decision 6.3)."""
    if location is None:
        as_text = {
            k: json.dumps(v, sort_keys=True) if isinstance(v, dict) else str(v)
            for k, v in params.items()
        }
        return _send(_search_url(base_url, as_text))
    return _send(_search_url(base_url), {**params, "lat": location[0], "lon": location[1]})


def error_text(body: dict) -> str:
    """The message of an API error answer, {"error": {"code", "message"}}."""
    error = body.get("error")
    if isinstance(error, dict):
        return str(error.get("message") or error.get("code") or "")
    return str(error or "")


def check_eval_mode(base_url: str) -> None:
    """A server with EVAL_MODE=1 takes mode in a URL; one without refuses it as an unknown
    parameter (422)."""
    status, body = search(base_url, {"q": "eval mode check", "mode": "lexical"})
    if status == 200:
        return
    if status == 422:
        raise EvalSetupError(
            f"{base_url} refuses eval parameters ({error_text(body)}); start it with "
            "EVAL_MODE=1 (or leave out --base-url and let the eval start its own server)"
        )
    raise EvalSetupError(f"{base_url} answered the eval-mode check with HTTP {status}")


def _params(
    q: Query, mode: str, k: int, index_version: int | None, weights: dict | None = None
) -> dict:
    """The search's fields, without the location (search() sends that)."""
    params: dict = {"q": q.text, "city": q.city, "limit": k, "mode": mode}
    if index_version is not None:
        params["indexVersion"] = index_version
    if weights:
        params["weights"] = weights
    return params


def merge_weights(base: dict, overrides: dict | None = None) -> dict:
    """base with the overrides applied, the area's keys one by one, as the search API
    applies them; base is not changed."""
    weights = {k: dict(v) if isinstance(v, dict) else v for k, v in base.items()}
    for key, value in (overrides or {}).items():
        if isinstance(value, dict) and isinstance(weights.get(key), dict):
            weights[key] = {**weights[key], **value}
        else:
            weights[key] = value
    return weights


def effective_weights(overrides: dict | None = None) -> dict:
    """config/weights.json with the overrides applied."""
    return merge_weights(load_json_config("weights"), overrides)


def run_api(
    base_url: str,
    mode: str,
    queries: list[Query],
    k: int = RUN_K,
    index_version: int | None = None,
    weights: dict | None = None,
    model: str | None = None,
) -> Run:
    """One request per query, after one unrecorded warm-up request.

    weights overrides config/weights.json for these requests (eval mode). With model, every
    answer must come from an index version built with that model (config/models.json key).
    """
    results: dict[str, list[str]] = {}
    latency: dict[str, float] = {}
    versions: set[int] = set()
    models: set[str] = set()
    if queries:
        first = queries[0]
        search(base_url, _params(first, mode, k, index_version, weights), first.user_location)
    for q in queries:
        start = time.perf_counter()
        status, body = search(
            base_url, _params(q, mode, k, index_version, weights), q.user_location
        )
        elapsed = (time.perf_counter() - start) * 1000
        if status != 200:
            raise EvalRunError(
                f"{mode}: query {q.id} got HTTP {status} {error_text(body)}".rstrip()
            )
        answered = int(body["indexVersion"])
        if index_version is not None and answered != index_version:
            raise EvalRunError(
                f"{mode}: asked for index version {index_version}, the server answered with "
                f"{answered}; it may be an old build (drop --skip-build) or not in EVAL_MODE"
            )
        answered_model = body.get("embedModel")
        if model is not None and answered_model != model:
            raise EvalRunError(
                f"{mode}: index version {answered} answered with model {answered_model}, "
                f"expected {model}; it may be an old build (drop --skip-build)"
            )
        if mode != "lexical" and "lexical_only" in body.get("hints", []):
            raise EvalRunError(
                f"{mode}: query {q.id} fell back to keyword search (lexical_only), so this "
                f"would not measure {mode}; check web/models and the index's embedding model"
            )
        results[q.id] = list(dict.fromkeys(r["key"] for r in body.get("results", [])))
        latency[q.id] = round(elapsed, 2)
        versions.add(answered)
        if answered_model is not None:
            models.add(answered_model)
    if len(versions) > 1:
        raise EvalRunError(f"{mode}: the index version changed during the run ({versions})")
    return Run(
        system=mode,
        split=_split_of(queries),
        created_at=_now(),
        index_version=versions.pop() if versions else (index_version or 0),
        git_sha=git_sha(),
        config={
            "mode": mode,
            "k": k,
            "weights": effective_weights(weights),
            "embed_model": models.pop() if len(models) == 1 else None,
        },
        results=results,
        latency_ms=latency,
    )


def _live_version(conn) -> int:
    row = conn.execute("select id from index_version where status = 'live'").fetchone()
    if row is None:
        raise EvalSetupError("no live index version; run engine index build first")
    return int(row[0])


def run_legacy(conn, system: str, queries: list[Query], k: int = RUN_K, embedder=None) -> Run:
    """The 2025 rankers on the live version, with the raw query text as in 2025.

    legacy_minilm_location always had a user location in 2025; queries without one
    use their city's center (decision 4.6).
    """
    if system not in LEGACY_SYSTEMS:
        raise ValueError(f"not a legacy system: {system}")
    version = _live_version(conn)
    docs = load_corpus(conn)
    results: dict[str, list[str]] = {}
    config: dict = {"k": k}
    if system == "legacy_tfidf":
        for q in queries:
            results[q.id] = [key for key, _ in legacy_tfidf(docs, q.text, k)]
    else:
        if embedder is None:
            from engine.index.embed import Embedder

            embedder = Embedder("minilm", load_data_dir() / "models")
        vectors = embedder.embed_documents([d.text for d in docs])
        config["location"] = "user_location, else the city center"
        for q in queries:
            lat, lon = q.user_location or load_city(q.city).center
            ranked = legacy_minilm_location(docs, q.text, lat, lon, embedder, k, vectors=vectors)
            results[q.id] = [key for key, _ in ranked]
    return Run(
        system=system,
        split=_split_of(queries),
        created_at=_now(),
        index_version=version,
        git_sha=git_sha(),
        config=config,
        results=results,
    )


def run_systems(
    systems: list[str],
    queries: list[Query],
    *,
    base_url: str | None,
    conn=None,
    k: int = RUN_K,
    index_version: int | None = None,
) -> list[Run]:
    runs = []
    for system in systems:
        if system in API_SYSTEMS:
            if base_url is None:
                raise EvalSetupError(f"{system} needs an eval server")
            runs.append(run_api(base_url, system, queries, k, index_version))
        else:
            runs.append(run_legacy(conn, system, queries, k))
    return runs


def check_versions(runs: list[Run], live_version: int) -> None:
    """Runs must come from the version the labels are mapped with."""
    for run in runs:
        if run.index_version != live_version:
            raise EvalRunError(
                f"{run.system} ran on index version {run.index_version}, but the live version "
                f"is {live_version} (a refresh during the run?); run again"
            )


def run_stamp(run: Run) -> str:
    """<YYYY-MM-DD>-<HHMMSS> of the run, local time, for file names."""
    return f"{run.created_at[:10]}-{run.created_at[11:19].replace(':', '')}"


def save_run(run: Run, directory: Path, tag: str = "") -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    name = run.system + (f"-{tag}" if tag else "")
    path = directory / f"{name}-{run_stamp(run)}-{run.split}.json"
    path.write_text(json.dumps(asdict(run), indent=1, sort_keys=True) + "\n", encoding="utf-8")
    return path


def load_run(path: Path) -> Run:
    return Run(**json.loads(path.read_text(encoding="utf-8")))
