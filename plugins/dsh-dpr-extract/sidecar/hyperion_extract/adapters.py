"""A4: hybrid extraction adapters (Xiaomi OCR-0, IBM Granite Docling 2B).

Every adapter has three backends:
* ``mock``   - deterministic test double; returns what the fixture says. Never claims inference.
* ``replay`` - reads a stored engine output (Phase A gpu_runs / runs) for the same page.
* ``live``   - real local inference. NOT VERIFIED: no GPU host was available (owner, 4 Dec 2026).
               It raises unless HYPERION_ALLOW_LIVE=1 and the model id is configured, so a
               missing GPU can never be mistaken for a passed run.
The model ids are configuration, not code (ARCHITECTURE O6/O9).
"""
from __future__ import annotations

import hashlib
import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path


@dataclass
class Candidate:
    fact_key: str          # stable key, e.g. "pavement.vdf.mcv"
    label: str
    parameter_code: str
    raw_value: str | None
    raw_unit: str | None = None
    bbox: list[float] | None = None   # normalised 0-1, top-left origin
    confidence: float | None = None
    extra: dict = field(default_factory=dict)


@dataclass
class EngineOutput:
    engine: str
    engine_version: str
    model_revision: str | None
    mode: str                 # mock | replay | live
    page_index: int
    candidates: list[Candidate]
    params_hash: str
    source: str | None = None # replay source file / fixture id

    def payload(self) -> dict:
        return {"engine": self.engine, "mode": self.mode, "page_index": self.page_index,
                "candidates": [asdict(c) for c in self.candidates], "source": self.source}


class LiveInferenceUnavailable(RuntimeError):
    pass


class EngineAdapter:
    name = "base"
    engine_version = "adapter/1"
    model_env = ""

    def __init__(self, backend: str = "mock", fixtures: dict | None = None, replay_dir: Path | None = None, params: dict | None = None):
        if backend not in ("mock", "replay", "live"):
            raise ValueError(backend)
        self.backend, self.fixtures, self.replay_dir, self.params = backend, fixtures or {}, replay_dir, params or {}
        self.loaded = False

    # lifecycle (the worker calls these; one model per process)
    def load(self):
        if self.backend == "live":
            model = os.environ.get(self.model_env)
            if os.environ.get("HYPERION_ALLOW_LIVE") != "1" or not model:
                raise LiveInferenceUnavailable(f"{self.name}: live inference not configured/verified (needs GPU host, {self.model_env})")
            self._load_live(model)
        self.loaded = True

    def unload(self):
        self.loaded = False

    def _load_live(self, model: str):  # pragma: no cover - hardware acceptance task
        raise LiveInferenceUnavailable(f"{self.name}: live loader is a hardware acceptance task (A4b)")

    def params_hash(self) -> str:
        return hashlib.sha256(json.dumps({"engine": self.name, "backend": self.backend, **self.params}, sort_keys=True).encode()).hexdigest()[:16]

    def infer(self, doc_sha: str, page_index: int, regions: list[dict] | None = None) -> EngineOutput:
        if not self.loaded:
            raise RuntimeError(f"{self.name} not loaded")
        if self.backend == "mock":
            cands = [Candidate(**c) for c in self.fixtures.get((doc_sha, page_index), self.fixtures.get(page_index, []))]
            return EngineOutput(self.name, self.engine_version, None, "mock", page_index, cands, "mock:" + self.params_hash(), "fixture")
        if self.backend == "replay":
            f = Path(self.replay_dir) / f"{doc_sha[:12]}-p{page_index}.{self.name}.json"
            if not f.exists():
                return EngineOutput(self.name, self.engine_version, None, "replay", page_index, [], "replay:" + self.params_hash(), f"missing:{f.name}")
            data = json.loads(f.read_text(encoding="utf-8"))
            cands = [Candidate(**c) for c in data["candidates"]]
            return EngineOutput(self.name, data.get("engine_version", self.engine_version), data.get("model_revision"), "replay",
                                page_index, cands, "replay:" + self.params_hash(), f.name)
        return self._infer_live(doc_sha, page_index, regions)  # pragma: no cover

    def _infer_live(self, doc_sha, page_index, regions):  # pragma: no cover
        raise LiveInferenceUnavailable(self.name)


class XiaomiOCR0Adapter(EngineAdapter):
    """Region OCR and full-page OCR (xiaomi-region / xiaomi-page). Model id: HYPERION_XIAOMI_MODEL."""
    name = "xiaomi-region"
    model_env = "HYPERION_XIAOMI_MODEL"


class XiaomiOCR0PageAdapter(XiaomiOCR0Adapter):
    name = "xiaomi-page"


class GraniteDocling2BAdapter(EngineAdapter):
    """Layout, tables, formulas (granite-2b). Model id: HYPERION_GRANITE_MODEL."""
    name = "granite-2b"
    model_env = "HYPERION_GRANITE_MODEL"


ADAPTERS = {a.name: a for a in (XiaomiOCR0Adapter, XiaomiOCR0PageAdapter, GraniteDocling2BAdapter)}
