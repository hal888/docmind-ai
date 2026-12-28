"""
Thin embedding clients for providers where LangChain OpenAIEmbeddings mismatches the HTTP API.
"""

from __future__ import annotations

import hashlib
import math

import httpx
from langchain_core.embeddings import Embeddings

from .hybrid_retriever import tokenize_multilingual

_BATCH = 32


def _norm_texts(texts: list[str]) -> list[str]:
    return [(t.replace("\n", " ").strip() or " ") for t in texts]


class GroqEmbeddings(Embeddings):
    """Groq OpenAI /v1/embeddings with explicit JSON input: list[str]."""

    def __init__(self, api_key: str, model: str, base_url: str = "https://api.groq.com/openai/v1") -> None:
        self._key = api_key
        self._model = model
        self._base = base_url.rstrip("/")

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        normed = _norm_texts(texts)
        headers = {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}
        out: list[list[float]] = []
        with httpx.Client(timeout=120.0) as client:
            for i in range(0, len(normed), _BATCH):
                batch = normed[i : i + _BATCH]
                r = client.post(
                    f"{self._base}/embeddings",
                    headers=headers,
                    json={"model": self._model, "input": batch},
                )
                r.raise_for_status()
                data = r.json()
                rows = sorted(data.get("data", []), key=lambda x: x.get("index", 0))
                out.extend(row["embedding"] for row in rows)
        return out

    def embed_query(self, text: str) -> list[float]:
        headers = {"Authorization": f"Bearer {self._key}", "Content-Type": "application/json"}
        t = _norm_texts([text])[0]
        with httpx.Client(timeout=60.0) as client:
            r = client.post(
                f"{self._base}/embeddings",
                headers=headers,
                json={"model": self._model, "input": t},
            )
            r.raise_for_status()
            data = r.json()
        rows = sorted(data.get("data", []), key=lambda x: x.get("index", 0))
        return rows[0]["embedding"]


class GeminiEmbeddings(Embeddings):
    """Gemini REST embedContent / batchEmbedContents (not OpenAI-compat)."""

    def __init__(self, api_key: str, model: str) -> None:
        self._key = api_key
        self._resource = model if model.startswith("models/") else f"models/{model}"

    def _embedding_v2(self) -> bool:
        return "embedding-2" in self._resource.lower()

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        normed = _norm_texts(texts)
        url = f"https://generativelanguage.googleapis.com/v1beta/{self._resource}:batchEmbedContents"
        headers = {"x-goog-api-key": self._key, "Content-Type": "application/json"}
        out: list[list[float]] = []
        with httpx.Client(timeout=120.0) as client:
            for i in range(0, len(normed), _BATCH):
                batch = normed[i : i + _BATCH]
                if self._embedding_v2():
                    reqs = [
                        {
                            "model": self._resource,
                            "content": {
                                "parts": [{"text": f"title: none | text: {t}"}],
                            },
                        }
                        for t in batch
                    ]
                else:
                    reqs = [
                        {
                            "model": self._resource,
                            "content": {"parts": [{"text": t}]},
                            "taskType": "RETRIEVAL_DOCUMENT",
                        }
                        for t in batch
                    ]
                body = {"requests": reqs}
                r = client.post(url, headers=headers, json=body)
                r.raise_for_status()
                data = r.json()
                chunk_out: list[list[float]] = []
                for emb in data.get("embeddings", []):
                    vals = emb.get("values")
                    if vals is not None:
                        chunk_out.append(list(vals))
                if len(chunk_out) != len(batch):
                    raise ValueError("Gemini batchEmbedContents: unexpected response length")
                out.extend(chunk_out)
        return out

    def embed_query(self, text: str) -> list[float]:
        url = f"https://generativelanguage.googleapis.com/v1beta/{self._resource}:embedContent"
        headers = {"x-goog-api-key": self._key, "Content-Type": "application/json"}
        t = _norm_texts([text])[0]
        if self._embedding_v2():
            body = {
                "model": self._resource,
                "content": {
                    "parts": [{"text": f"task: question answering | query: {t}"}],
                },
            }
        else:
            body = {
                "model": self._resource,
                "content": {"parts": [{"text": t}]},
                "taskType": "RETRIEVAL_QUERY",
            }
        with httpx.Client(timeout=60.0) as client:
            r = client.post(url, headers=headers, json=body)
            r.raise_for_status()
            data = r.json()
        emb = data.get("embedding") or {}
        vals = emb.get("values")
        if not vals:
            raise ValueError("Gemini embedContent: missing values")
        return list(vals)


class LocalHashEmbeddings(Embeddings):
    """
    零联网纯本地确定性哈希向量器（384 维 L2 归一化）。

    用途：当所有云端 Embedding 不可用且本地 HuggingFace 模型无法联网下载时，
    作为最终离线兜底方案，毫秒级完成中英文文档索引构建并与 BM25 混合检索协同工作。
    """

    def __init__(self, dim: int = 384) -> None:
        self.dim = dim

    def _embed_one(self, text: str) -> list[float]:
        vec = [0.0] * self.dim
        tokens = tokenize_multilingual(text or "")
        if not tokens:
            vec[0] = 1.0
            return vec

        for tok in tokens:
            digest = hashlib.blake2b(tok.encode("utf-8"), digest_size=8).digest()
            idx = int.from_bytes(digest[:4], "little") % self.dim
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[idx] += sign

        norm = math.sqrt(sum(v * v for v in vec))
        if norm > 0:
            vec = [v / norm for v in vec]
        return vec

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._embed_one(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed_one(text)
