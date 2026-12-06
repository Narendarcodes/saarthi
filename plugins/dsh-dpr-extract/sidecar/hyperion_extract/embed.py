"""Embeddings for both corpora (768 dims, ARCHITECTURE C-embeddings: EmbeddingGemma 2).

``HashingEmbedder`` is a MOCK: a deterministic feature-hashing vector so pgvector storage,
indexing and fusion can be tested without a model. It is registered with is_mock=true and
retrieval results computed with it are labelled mock. The real EmbeddingGemma 2 adapter is a
configured model (HYPERION_EMBED_MODEL) whose CPU throughput is still unverified (EVALS §5.5).
"""
from __future__ import annotations

import hashlib
import json
import os
import math
import re

DIMS = 768
_TOK = re.compile(r"[a-z0-9]+(?:\.[0-9]+)*")


class HashingEmbedder:
    model_id = "mock-hashing-768"
    name = "feature-hashing (MOCK, not EmbeddingGemma)"
    is_mock = True

    def embed(self, text: str) -> list[float]:
        v = [0.0] * DIMS
        toks = _TOK.findall(text.lower())
        for t in toks + [a + "_" + b for a, b in zip(toks, toks[1:])]:
            h = int(hashlib.md5(t.encode()).hexdigest(), 16)
            v[h % DIMS] += 1.0 if (h >> 9) & 1 else -1.0
        n = math.sqrt(sum(x * x for x in v)) or 1.0
        return [x / n for x in v]

    def register(self, conn):
        conn.execute("INSERT INTO core.embedding_models (id, name, revision, dims, is_mock) VALUES (%s,%s,'1',%s,true) ON CONFLICT (id) DO NOTHING",
                     (self.model_id, self.name, DIMS))

    def store(self, conn, table: str, chunk_id, text: str):
        assert table in ("core.evidence_embeddings", "standards.embeddings")
        self.register(conn)
        conn.execute(f"INSERT INTO {table} (chunk_id, model_id, embedding) VALUES (%s,%s,%s::vector) ON CONFLICT DO NOTHING",
                     (chunk_id, self.model_id, "[" + ",".join(f"{x:.6f}" for x in self.embed(text)) + "]"))

    def literal(self, text: str) -> str:
        return "[" + ",".join(f"{x:.6f}" for x in self.embed(text)) + "]"


class SentenceTransformerEmbedder:
    """Real local embedder (EmbeddingGemma 2 via sentence-transformers), CPU by default.

    Selected only when HYPERION_EMBED_MODEL is set (a HF repo id or a local snapshot path);
    HYPERION_EMBED_REVISION pins the HF commit and is part of model_id, so vectors from different
    models or revisions never share an index key. Only the text tower is kept (vision/audio towers
    are dropped) and weights run in float32: bf16 on CPU was too slow and the full fp32 model did
    not fit in 8 GB. Query/document prompts come from the model's own config.
    """
    is_mock = False

    def __init__(self, model: str, revision: str | None = None, device: str = "cpu", max_seq_length: int = 512):
        import torch
        from sentence_transformers import SentenceTransformer
        self._m = SentenceTransformer(model, revision=revision, device=device, model_kwargs={"dtype": torch.bfloat16})
        inner = getattr(self._m[0].auto_model, "model", self._m[0].auto_model)
        for n in [n for n, _ in inner.named_children() if any(k in n for k in ("vision", "audio"))]:
            delattr(inner, n)
        self._m.float()
        self._m.max_seq_length = max_seq_length
        dims = self._m.get_embedding_dimension() if hasattr(self._m, "get_embedding_dimension") else self._m.get_sentence_embedding_dimension()
        if dims != DIMS:
            raise ValueError(f"{model} gives {dims}-d vectors; the index is {DIMS}-d")
        self.base_id, self.revision = _base_id(model), revision or "unpinned"
        self.model_id = f"{self.base_id}@{self.revision}"
        self.name = f"{self.base_id} (sentence-transformers, text tower, fp32, {device})"
        self.prompts = dict(self._m.prompts or {})
        # calibrated 6 Dec 2026 on EmbeddingGemma-300m (NH-753B + IRC:37): relevant max cos 0.43-0.69, off-topic <= 0.28
        self.dense_floor = float(os.environ.get("HYPERION_EMBED_DENSE_FLOOR", "0.40"))

    def register(self, conn):
        conn.execute("INSERT INTO core.embedding_models (id, name, revision, dims, prompt_template, dtype, is_mock) VALUES (%s,%s,%s,%s,%s,'float32',false) "
                     "ON CONFLICT (id) DO NOTHING",
                     (self.model_id, self.name, self.revision, DIMS, json.dumps({k: self.prompts.get(k) for k in ("query", "document")})))

    @staticmethod
    def _lit(v) -> str:
        return "[" + ",".join(f"{float(x):.6f}" for x in v) + "]"

    def store_many(self, conn, table: str, rows, batch_size: int = 16) -> int:
        """rows: [(chunk_id, text)]. Embeds as documents and inserts (idempotent per chunk/model)."""
        assert table in ("core.evidence_embeddings", "standards.embeddings")
        self.register(conn)
        rows = list(rows)
        vecs = self._m.encode_document([t for _, t in rows], batch_size=batch_size, normalize_embeddings=True) if rows else []
        for (cid, _), v in zip(rows, vecs):
            conn.execute(f"INSERT INTO {table} (chunk_id, model_id, embedding) VALUES (%s,%s,%s::vector) ON CONFLICT DO NOTHING",
                         (cid, self.model_id, self._lit(v)))
        return len(rows)

    def store(self, conn, table: str, chunk_id, text: str):
        self.store_many(conn, table, [(chunk_id, text)])

    def literal(self, text: str) -> str:
        return self._lit(self._m.encode_query([text], normalize_embeddings=True)[0])


def _base_id(model: str) -> str:
    """HF repo id for a repo id or an HF-cache snapshot path (.../models--org--name/snapshots/<sha>)."""
    for part in model.replace("\\", "/").split("/"):
        if part.startswith("models--"):
            return part[len("models--"):].replace("--", "/")
    return model


def get_embedder():
    """Mock unless HYPERION_EMBED_MODEL is set (CI and tests stay on the mock)."""
    import os
    model = os.environ.get("HYPERION_EMBED_MODEL")
    if not model:
        return HashingEmbedder()
    return SentenceTransformerEmbedder(model, os.environ.get("HYPERION_EMBED_REVISION"), os.environ.get("HYPERION_EMBED_DEVICE", "cpu"))


def backfill(conn, embedder, batch_size: int = 16) -> dict:
    """Embed every active chunk (both corpora) that has no vector for this embedder's model_id."""
    out = {"model_id": embedder.model_id, "is_mock": embedder.is_mock}
    for corpus, chunks, table in (("evidence", "core.evidence_chunks", "core.evidence_embeddings"), ("standards", "standards.chunks", "standards.embeddings")):
        rows = conn.execute(f"SELECT c.id, c.text FROM {chunks} c WHERE c.is_active AND NOT EXISTS "
                            f"(SELECT 1 FROM {table} x WHERE x.chunk_id=c.id AND x.model_id=%s) ORDER BY c.id", (embedder.model_id,)).fetchall()
        n = 0
        for i in range(0, len(rows), 64):
            part = [(r["id"], r["text"]) for r in rows[i:i + 64]]
            if hasattr(embedder, "store_many"):
                n += embedder.store_many(conn, table, part, batch_size)
            else:
                for cid, t in part:
                    embedder.store(conn, table, cid, t); n += 1
            conn.commit()
        out[corpus] = n
    return out
