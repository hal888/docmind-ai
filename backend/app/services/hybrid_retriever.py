"""
混合检索模块（Hybrid Retriever: BM25 + FAISS RRF 融合）

职责：
1. 提供支持中英文混合文本的轻量级分词器（英文/数字词元 + 中文单字与双字 2-gram），
   解决纯空格分词在中文知识库场景下召回率低的问题。
2. 实现标准 Okapi BM25 稀疏检索，弥补纯向量检索在专有名词、型号、编号、精确数值上的漏检。
3. 提供 RRF（Reciprocal Rank Fusion）倒数排名融合算法，将 FAISS 稠密向量检索与
   BM25 稀疏关键词检索结果统一排序，并在 Document.metadata 中注入可解释的得分信息，
   供前端“可视化溯源卡片”和“检索调试面板”展示。
"""

from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any

from langchain_core.documents import Document

# 匹配英文/数字词元（至少 2 个字符，或单个数字/型号片段）以及中文汉字
_EN_TOKEN_RE = re.compile(r"[a-zA-Z0-9]+(?:[._-][a-zA-Z0-9]+)*")
_CJK_SEQ_RE = re.compile(r"[\u4e00-\u9fff]+")

# 常见中英文停用词，避免高频虚词干扰 BM25 权重
_STOPWORDS: frozenset[str] = frozenset(
    {
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
        "have", "has", "had", "not", "but", "you", "your", "can", "will", "into",
        "的", "了", "在", "是", "和", "与", "或", "及", "对", "中", "有", "为", "也",
        "就", "都", "而", "被", "把", "让", "给", "将", "以", "上", "下", "这", "那",
    }
)


def tokenize_multilingual(text: str) -> list[str]:
    """
    中英文混合分词器（无需额外 C 扩展依赖）。

    策略：
    - 英文与数字：转小写后按词元提取（支持如 `gpt-4o`、`v1.0`、`150°C` 等）。
    - 中文连续汉字：同时生成单字和相邻双字（2-gram），兼顾精准词组匹配与模糊字面命中。
    - 过滤常见虚词停用词。
    """
    if not text:
        return []

    tokens: list[str] = []

    # 1. 提取英文与数字词元
    for match in _EN_TOKEN_RE.findall(text.lower()):
        if len(match) >= 1 and match not in _STOPWORDS:
            tokens.append(match)

    # 2. 提取中文单字 + 双字 2-gram
    for seq in _CJK_SEQ_RE.findall(text):
        length = len(seq)
        for i, ch in enumerate(seq):
            if ch not in _STOPWORDS:
                tokens.append(ch)
            if i + 1 < length:
                bigram = seq[i : i + 2]
                tokens.append(bigram)

    return tokens


class HybridBM25Index:
    """
    面向会话级分块集合的内存 Okapi BM25 检索引擎。

    特点：
    - 构建速度快（毫秒级），适合单会话数十至数千分块的动态增删。
    - 原生支持按 `doc_ids` 过滤，确保多文档勾选范围精确生效。
    """

    def __init__(
        self,
        documents: list[Document],
        k1: float = 1.5,
        b: float = 0.75,
    ) -> None:
        """
        初始化 BM25 索引。

        Args:
            documents: 当前会话全部文档分块列表。
            k1: 词频饱和参数（默认 1.5）。
            b: 文档长度归一化参数（默认 0.75）。
        """
        self.documents = documents
        self.k1 = k1
        self.b = b
        self.corpus_size = len(documents)

        self._doc_freqs: list[Counter[str]] = []
        self._doc_lens: list[int] = []
        self._idf: dict[str, float] = {}
        self._avgdl: float = 0.0

        self._build()

    def _build(self) -> None:
        """预计算每个分块的词频统计与语料库 IDF 权重。"""
        if self.corpus_size == 0:
            return

        df: Counter[str] = Counter()
        total_len = 0

        for doc in self.documents:
            tokens = tokenize_multilingual(doc.page_content)
            freq = Counter(tokens)
            self._doc_freqs.append(freq)
            doc_len = len(tokens)
            self._doc_lens.append(doc_len)
            total_len += doc_len

            for term in freq:
                df[term] += 1

        self._avgdl = total_len / max(1, self.corpus_size)

        # 使用平滑 IDF 公式，防止语料库文档极少时出现负值
        for term, doc_count in df.items():
            self._idf[term] = math.log(
                1.0 + (self.corpus_size - doc_count + 0.5) / (doc_count + 0.5)
            )

    def search(
        self,
        query: str,
        k: int = 4,
        doc_ids: set[str] | None = None,
    ) -> list[tuple[Document, float]]:
        """
        执行 BM25 关键词检索。

        Args:
            query: 用户查询文本。
            k: 返回前 k 条最相关分块。
            doc_ids: 可选文档 ID 白名单；若非空，仅在该范围内检索。

        Returns:
            按 BM25 得分降序排列的 `(Document, bm25_score)` 列表。
        """
        if self.corpus_size == 0:
            return []

        query_tokens = tokenize_multilingual(query)
        if not query_tokens:
            return []

        scored: list[tuple[int, float]] = []
        for idx, doc in enumerate(self.documents):
            if doc_ids is not None:
                doc_id = str(doc.metadata.get("doc_id", ""))
                if doc_id not in doc_ids:
                    continue

            freq = self._doc_freqs[idx]
            doc_len = self._doc_lens[idx]
            if doc_len == 0:
                continue

            score = 0.0
            for term in query_tokens:
                tf = freq.get(term, 0)
                if tf == 0:
                    continue
                idf = self._idf.get(term, 0.0)
                denom = tf + self.k1 * (
                    1.0 - self.b + self.b * (doc_len / max(1.0, self._avgdl))
                )
                score += idf * (tf * (self.k1 + 1.0)) / denom

            if score > 0.0:
                scored.append((idx, score))

        scored.sort(key=lambda item: item[1], reverse=True)
        return [(self.documents[idx], round(score, 4)) for idx, score in scored[:k]]


def _chunk_signature(doc: Document) -> str:
    """
    生成分块唯一标识，用于把 FAISS 与 BM25 召回的同一分块合并去重。
    """
    doc_id = str(doc.metadata.get("doc_id", doc.metadata.get("source_file", "")))
    chunk_idx = doc.metadata.get("chunk_index", "")
    page = doc.metadata.get("page", "")
    return f"{doc_id}::{page}::{chunk_idx}::{doc.page_content[:64]}"


def fuse_rrf(
    vector_hits: list[tuple[Document, float]],
    bm25_hits: list[tuple[Document, float]],
    k: int = 4,
    rrf_k: int = 60,
    vector_weight: float = 1.0,
    bm25_weight: float = 1.0,
) -> list[Document]:
    """
    使用倒数排名融合（Reciprocal Rank Fusion, RRF）合并向量检索与 BM25 检索结果。

    公式：
        rrf_score(d) = w_vec / (rrf_k + rank_vec(d)) + w_bm25 / (rrf_k + rank_bm25(d))

    同时将可解释的检索元数据写入返回 Document 的 metadata 副本中：
    - `rrf_score`: 融合后的综合得分（越高越相关）
    - `vector_score`: 向量相似度得分（0~1，越高越相似）
    - `bm25_score`: BM25 关键词匹配得分
    - `retrieval_source`: 命中通道（`hybrid` / `vector` / `bm25`）
    """
    merged: dict[str, dict[str, Any]] = {}

    # 1. 记录向量检索排名与相似度分数
    for rank, (doc, vec_score) in enumerate(vector_hits, start=1):
        sig = _chunk_signature(doc)
        entry = merged.setdefault(
            sig,
            {
                "doc": doc,
                "rrf_score": 0.0,
                "vector_score": None,
                "bm25_score": None,
                "has_vector": False,
                "has_bm25": False,
            },
        )
        entry["rrf_score"] += vector_weight / (rrf_k + rank)
        entry["vector_score"] = round(float(vec_score), 4)
        entry["has_vector"] = True

    # 2. 记录 BM25 检索排名与关键词分数
    for rank, (doc, bm25_score) in enumerate(bm25_hits, start=1):
        sig = _chunk_signature(doc)
        entry = merged.setdefault(
            sig,
            {
                "doc": doc,
                "rrf_score": 0.0,
                "vector_score": None,
                "bm25_score": None,
                "has_vector": False,
                "has_bm25": False,
            },
        )
        entry["rrf_score"] += bm25_weight / (rrf_k + rank)
        entry["bm25_score"] = round(float(bm25_score), 4)
        entry["has_bm25"] = True

    # 3. 按 RRF 综合得分降序排列，返回复制了 metadata 的 Document 对象（避免污染内存缓存）
    ranked = sorted(merged.values(), key=lambda x: x["rrf_score"], reverse=True)[:k]
    output: list[Document] = []
    for item in ranked:
        src_doc: Document = item["doc"]
        meta = dict(src_doc.metadata)
        if item["has_vector"] and item["has_bm25"]:
            channel = "hybrid"
        elif item["has_vector"]:
            channel = "vector"
        else:
            channel = "bm25"

        meta["rrf_score"] = round(float(item["rrf_score"]), 5)
        meta["vector_score"] = item["vector_score"]
        meta["bm25_score"] = item["bm25_score"]
        meta["retrieval_source"] = channel

        output.append(Document(page_content=src_doc.page_content, metadata=meta))

    return output
