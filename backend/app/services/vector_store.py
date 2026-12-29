"""
会话级多文档向量与混合检索存储服务（VectorStoreService）

职责：
1. 管理单个匿名会话（X-Chat-Session-Id）下的多文档知识库（PDF/DOCX/MD/TXT）。
2. 同时维护：
   - FAISS 稠密向量索引（磁盘持久化于 faiss_index/sessions/<uuid>/）
   - 会话文档元数据清单（documents.json）
   - 会话分块文本缓存（chunks.json），用于构建 BM25 稀疏索引以及单文档删除后的索引重建
3. 提供混合检索接口 `hybrid_search`（支持 hybrid / vector / bm25 三种模式及按 doc_ids 过滤）。
4. 保留原 `create_from_documents` 与 `similarity_search` 接口确保向后兼容。
"""

from __future__ import annotations

import json
import logging
import os
import shutil
from datetime import datetime, timezone
from typing import Any, cast

from langchain_community.embeddings import HuggingFaceEmbeddings
from langchain_community.vectorstores import FAISS
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings
from langchain_openai import OpenAIEmbeddings

from ..config import AIProvider, get_embedding_fallback_chain, get_settings
from .embedding_clients import GeminiEmbeddings, GroqEmbeddings, LocalHashEmbeddings
from .hybrid_retriever import HybridBM25Index, fuse_rrf

logger = logging.getLogger(__name__)

# 进程级本地 CPU Embedding 缓存：避免多会话或重复加载时反复初始化/联网检查
_LOCAL_HF_EMBEDDINGS_CACHE: dict[str, Embeddings] = {}


class VectorStoreService:
    """
    会话级多文档向量库 + BM25 混合检索服务。
    """

    def __init__(self, session_id: str) -> None:
        self.settings = get_settings()
        self._session_id = session_id.strip()
        self.vectorstore: FAISS | None = None
        self.embeddings: Embeddings | None = None
        self._embedding_meta: dict[str, str] | None = None

        # 多文档元数据与全量分块缓存（支撑 BM25 与按文档删除/过滤）
        self._documents_meta: list[dict[str, Any]] = []
        self._all_chunks: list[Document] = []
        self._bm25_index: HybridBM25Index | None = None

        # 启动时尝试从磁盘恢复该会话的索引与文档清单
        self._try_load_from_disk()

    @staticmethod
    def sessions_directory() -> str:
        """``<backend>/<faiss_persist_dir>/sessions``（每个 UUID 对应一个子目录）。"""
        settings = get_settings()
        return os.path.join(
            os.path.dirname(os.path.dirname(os.path.dirname(__file__))),
            settings.faiss_persist_dir,
            "sessions",
        )

    @staticmethod
    def disk_path_for_session(session_id: str) -> str:
        """返回指定会话的磁盘持久化绝对路径。"""
        return os.path.join(
            VectorStoreService.sessions_directory(),
            session_id.strip(),
        )

    def _resolve_api_key(self, provider: AIProvider) -> str | None:
        if provider.name == "openrouter":
            return provider.api_key or self.settings.openrouter_api_key
        if provider.name == "openai":
            return provider.api_key or self.settings.openai_direct_api_key
        if provider.name == "groq":
            return provider.api_key or self.settings.groq_api_key
        if provider.name == "gemini":
            return provider.api_key or self.settings.google_api_key
        if provider.name == "huggingface":
            return provider.api_key or self.settings.hf_api_key
        return provider.api_key

    def _make_local_cpu_embeddings(self, model: str) -> Embeddings:
        """
        本地 CPU MiniLM 兜底向量化模型（优先纯离线读取本地缓存，零联网、秒级加载）。

        逻辑：
        1. 若进程内已缓存该模型实例，直接复用。
        2. 优先传入 `local_files_only=True` 从本地 HuggingFace 缓存秒加载，
           彻底避免 `transformers` 每次启动都发网络请求检查 `additional_chat_templates` 导致超时重试。
        3. 仅当本地尚未下载缓存时，才回退执行一次联网下载。
        """
        if model in _LOCAL_HF_EMBEDDINGS_CACHE:
            return _LOCAL_HF_EMBEDDINGS_CACHE[model]

        try:
            emb: Embeddings = HuggingFaceEmbeddings(
                model_name=model,
                model_kwargs={"device": "cpu", "local_files_only": True},
            )
            _LOCAL_HF_EMBEDDINGS_CACHE[model] = emb
            logger.info("Loaded local CPU embeddings from offline cache: %s", model)
            return emb
        except Exception:
            logger.info("Local cache miss for %s; downloading from Hub once...", model)

        emb = HuggingFaceEmbeddings(model_name=model, model_kwargs={"device": "cpu"})
        _LOCAL_HF_EMBEDDINGS_CACHE[model] = emb
        return emb

    def _make_embeddings(self, provider: AIProvider, model: str) -> Embeddings:
        if provider.name == "huggingface":
            if model in _LOCAL_HF_EMBEDDINGS_CACHE:
                return _LOCAL_HF_EMBEDDINGS_CACHE[model]
            key = self._resolve_api_key(provider)
            try:
                emb: Embeddings = HuggingFaceEmbeddings(
                    model_name=model,
                    model_kwargs={"device": "cpu", "local_files_only": True},
                )
                _LOCAL_HF_EMBEDDINGS_CACHE[model] = emb
                return emb
            except Exception:
                pass
            mk: dict[str, Any] = {"device": "cpu"}
            if key:
                mk["token"] = key
            emb = HuggingFaceEmbeddings(model_name=model, model_kwargs=mk)
            _LOCAL_HF_EMBEDDINGS_CACHE[model] = emb
            return emb
        if provider.name == "groq":
            key = self._resolve_api_key(provider)
            if not key:
                raise ValueError("GROQ_API_KEY missing")
            return GroqEmbeddings(
                api_key=key,
                model=model,
                base_url=provider.base_url.rstrip("/"),
            )
        if provider.name == "gemini":
            key = self._resolve_api_key(provider)
            if not key:
                raise ValueError("GOOGLE_API_KEY missing")
            return GeminiEmbeddings(api_key=key, model=model)
        key = self._resolve_api_key(provider)
        base_url = (
            self.settings.openrouter_api_base
            if provider.name == "openrouter"
            else provider.base_url
        )
        return OpenAIEmbeddings(  # type: ignore[call-arg]
            base_url=base_url,
            model=model,
            api_key=cast(Any, key),
        )

    def _embedding_candidates(self) -> list[tuple[AIProvider, str]]:
        return get_embedding_fallback_chain()

    # ------------------------------------------------------------------
    # 磁盘持久化辅助方法（FAISS + documents.json + chunks.json）
    # ------------------------------------------------------------------

    def _persist_path(self) -> str:
        return self.disk_path_for_session(self._session_id)

    def _meta_file_path(self) -> str:
        return os.path.join(self._persist_path(), "documents.json")

    def _chunks_file_path(self) -> str:
        return os.path.join(self._persist_path(), "chunks.json")

    def _embedding_meta_file_path(self) -> str:
        return os.path.join(self._persist_path(), "embedding_meta.json")

    def _make_embeddings_from_meta(self, meta: dict[str, Any]) -> Embeddings | None:
        provider_name = str(meta.get("provider", "")).strip()
        model_name = str(meta.get("model", "")).strip()
        if not provider_name:
            return None
        if provider_name == "local_hash":
            return LocalHashEmbeddings()
        if provider_name == "local_cpu":
            return self._make_local_cpu_embeddings(
                model_name or "sentence-transformers/all-MiniLM-L6-v2"
            )
        for provider, candidate_model in self._embedding_candidates():
            if provider.name == provider_name and (
                not model_name or candidate_model == model_name
            ):
                return self._make_embeddings(provider, model_name or candidate_model)
        return None

    def _rebuild_bm25(self) -> None:
        """根据当前全量分块重建内存 BM25 索引。"""
        if self._all_chunks:
            self._bm25_index = HybridBM25Index(self._all_chunks)
        else:
            self._bm25_index = None

    def _save_metadata_and_chunks(self) -> None:
        """将会话文档清单与分块内容落盘，支持服务重启后恢复混合检索与多文档列表。"""
        path = self._persist_path()
        os.makedirs(path, exist_ok=True)

        with open(self._meta_file_path(), "w", encoding="utf-8") as f:
            json.dump(self._documents_meta, f, ensure_ascii=False, indent=2)

        serialized_chunks = [
            {"page_content": doc.page_content, "metadata": doc.metadata}
            for doc in self._all_chunks
        ]
        with open(self._chunks_file_path(), "w", encoding="utf-8") as f:
            json.dump(serialized_chunks, f, ensure_ascii=False)

    def _load_metadata_and_chunks(self) -> None:
        """从磁盘恢复文档清单与分块缓存。"""
        meta_path = self._meta_file_path()
        chunks_path = self._chunks_file_path()

        if os.path.exists(meta_path):
            try:
                with open(meta_path, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, list):
                        self._documents_meta = data
            except Exception as exc:
                logger.warning("Failed to load documents.json: %s", exc)

        if os.path.exists(chunks_path):
            try:
                with open(chunks_path, "r", encoding="utf-8") as f:
                    raw_chunks = json.load(f)
                    if isinstance(raw_chunks, list):
                        self._all_chunks = [
                            Document(
                                page_content=item.get("page_content", ""),
                                metadata=item.get("metadata", {}),
                            )
                            for item in raw_chunks
                        ]
            except Exception as exc:
                logger.warning("Failed to load chunks.json: %s", exc)

        self._rebuild_bm25()

    def _try_load_from_disk(self) -> None:
        """尝试从磁盘加载当前会话的 FAISS 索引与文档缓存。"""
        self._load_metadata_and_chunks()

        path = self._persist_path()
        index_file = os.path.join(path, "index.faiss")
        if not os.path.exists(index_file):
            return

        last_error: Exception | None = None
        emb_meta_path = self._embedding_meta_file_path()
        if os.path.exists(emb_meta_path):
            try:
                with open(emb_meta_path, "r", encoding="utf-8") as f:
                    saved_meta = json.load(f)
                if isinstance(saved_meta, dict):
                    emb = self._make_embeddings_from_meta(saved_meta)
                    if emb is not None:
                        self.vectorstore = FAISS.load_local(
                            path,
                            emb,
                            allow_dangerous_deserialization=True,
                        )
                        self.embeddings = emb
                        self._embedding_meta = {
                            "provider": str(saved_meta.get("provider", "")),
                            "model": str(saved_meta.get("model", "")),
                        }
                        logger.info(
                            "Loaded persisted FAISS index from %s using saved embedding meta (%s / %s)",
                            path,
                            self._embedding_meta["provider"],
                            self._embedding_meta["model"],
                        )
                        return
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "FAISS load with saved embedding_meta.json failed: %s", exc
                )

        for provider, model in self._embedding_candidates():
            try:
                emb = self._make_embeddings(provider, model)
                self.vectorstore = FAISS.load_local(
                    path,
                    emb,
                    allow_dangerous_deserialization=True,
                )
                self.embeddings = emb
                logger.info(
                    "Loaded persisted FAISS index from %s (embeddings: %s / %s)",
                    path,
                    provider.name,
                    model,
                )
                return
            except Exception as exc:
                last_error = exc
                logger.debug(
                    "FAISS load with %s / %s failed: %s",
                    provider.name,
                    model,
                    exc,
                )

        try:
            emb = self._make_local_cpu_embeddings(
                "sentence-transformers/all-MiniLM-L6-v2"
            )
            self.vectorstore = FAISS.load_local(
                path,
                emb,
                allow_dangerous_deserialization=True,
            )
            self.embeddings = emb
            logger.info("Loaded persisted FAISS index using local CPU embeddings")
            return
        except Exception as exc:
            logger.debug("Local embedding load failed: %s", exc)

        try:
            emb = LocalHashEmbeddings()
            self.vectorstore = FAISS.load_local(
                path,
                emb,
                allow_dangerous_deserialization=True,
            )
            self.embeddings = emb
            logger.info("Loaded persisted FAISS index using offline LocalHashEmbeddings")
            return
        except Exception as exc:
            logger.debug("Offline LocalHashEmbeddings load failed: %s", exc)

        logger.warning(
            "Could not load persisted FAISS index from %s (last error: %s)",
            path,
            last_error,
        )

    def save_to_disk(self) -> None:
        """持久化当前会话的 FAISS 索引、文档清单与分块缓存。"""
        if self.vectorstore is not None:
            path = self._persist_path()
            os.makedirs(path, exist_ok=True)
            self.vectorstore.save_local(path)
            if self._embedding_meta:
                with open(self._embedding_meta_file_path(), "w", encoding="utf-8") as f:
                    json.dump(self._embedding_meta, f, ensure_ascii=False, indent=2)
            logger.info("Saved FAISS index to %s", path)
        self._save_metadata_and_chunks()

    def _build_faiss_with_fallback(
        self, documents: list[Document]
    ) -> tuple[FAISS, Embeddings]:
        """按云端优先级尝试构建 FAISS 索引，全部失败时回退本地 CPU MiniLM。"""
        candidates = self._embedding_candidates()
        last_error: Exception | None = None

        for provider, model in candidates:
            try:
                emb = self._make_embeddings(provider, model)
                vs = FAISS.from_documents(documents, emb)
                self._embedding_meta = {"provider": provider.name, "model": model}
                logger.info(
                    "Vector index built with embeddings: %s / %s",
                    provider.name,
                    model,
                )
                return vs, emb
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "Embedding attempt failed (%s / %s): %s",
                    provider.name,
                    model,
                    exc,
                    exc_info=logger.isEnabledFor(logging.DEBUG),
                )

        try:
            emb = self._make_local_cpu_embeddings(
                "sentence-transformers/all-MiniLM-L6-v2"
            )
            vs = FAISS.from_documents(documents, emb)
            self._embedding_meta = {
                "provider": "local_cpu",
                "model": "sentence-transformers/all-MiniLM-L6-v2",
            }
            logger.info("Vector index built with local CPU embeddings (MiniLM)")
            return vs, emb
        except Exception as exc:
            last_error = exc
            logger.warning("Local CPU embedding fallback failed: %s", exc)

        # 最终离线兜底：零联网确定性哈希向量（搭配 BM25 混合检索保证国内/断网环境零失败）
        try:
            emb = LocalHashEmbeddings()
            vs = FAISS.from_documents(documents, emb)
            self._embedding_meta = {
                "provider": "local_hash",
                "model": "local_hash_384",
            }
            logger.info("Vector index built with offline LocalHashEmbeddings fallback")
            return vs, emb
        except Exception as exc:
            last_error = exc
            logger.warning("Offline LocalHashEmbeddings fallback failed: %s", exc)

        err = last_error
        detail = f"{type(err).__name__}: {err!r}" if err else "unknown"
        raise RuntimeError(
            f"All embedding providers failed. Last error: {detail}"
        ) from err

    # ------------------------------------------------------------------
    # 多文档知识库管理接口
    # ------------------------------------------------------------------

    def add_documents(
        self,
        doc_id: str,
        file_name: str,
        file_type: str,
        file_size: int,
        total_pages: int,
        chunks: list[Document],
    ) -> dict[str, Any]:
        """
        向当前会话知识库增量添加一份文档。

        策略：
        - 如果已有活跃的 `embeddings` 实例，优先用同一向量空间构建子索引并 `merge_from` 合并，
          避免重复计算已有文档的 Embedding，大幅提升多文档上传速度；
        - 若维度不一致或合并失败，自动使用全量分块重建统一的 FAISS 索引。
        """
        if not chunks:
            raise ValueError("Cannot add a document with zero chunks.")

        if self.vectorstore is not None and self.embeddings is not None:
            try:
                new_vs = FAISS.from_documents(chunks, self.embeddings)
                self.vectorstore.merge_from(new_vs)
            except Exception as exc:
                logger.warning(
                    "Incremental FAISS merge failed (%s); rebuilding full session index.",
                    exc,
                )
                combined = self._all_chunks + chunks
                self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
                    combined
                )
        else:
            combined = self._all_chunks + chunks
            self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
                combined
            )

        # 更新内存文档清单与分块缓存（记录文档语言，支撑多语言自动隔离）
        doc_lang = str(chunks[0].metadata.get("lang", "")) if chunks else ""
        doc_meta = {
            "doc_id": doc_id,
            "file_name": file_name,
            "file_type": file_type,
            "file_size": file_size,
            "total_pages": total_pages,
            "chunks_count": len(chunks),
            "lang": doc_lang or "en",
            "status": "indexed",
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
        }
        self._documents_meta.append(doc_meta)
        self._all_chunks.extend(chunks)
        self._rebuild_bm25()
        self.save_to_disk()
        return doc_meta

    def list_documents(self) -> list[dict[str, Any]]:
        """返回当前会话已上传的所有文档元数据列表（兼容旧数据自动补齐 status）。"""
        return [
            {**d, "status": d.get("status", "indexed")}
            for d in self._documents_meta
        ]

    def reindex_all(self) -> dict[str, Any]:
        """
        一键重建当前会话的全部 FAISS 向量索引与 BM25 稀疏索引。

        适用于切换 Embedding 模型、批量增删后校验一致性或后台人工触发重建。
        """
        if not self._all_chunks:
            self.vectorstore = None
            self._bm25_index = None
            return {
                "reindexed_documents": 0,
                "reindexed_chunks": 0,
                "status": "empty",
            }

        self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
            self._all_chunks
        )
        self._rebuild_bm25()
        for meta in self._documents_meta:
            meta["status"] = "indexed"
        self.save_to_disk()
        return {
            "reindexed_documents": len(self._documents_meta),
            "reindexed_chunks": len(self._all_chunks),
            "status": "indexed",
        }

    def delete_document(self, doc_id: str) -> bool:
        """
        从当前会话知识库中删除指定文档，并同步更新 FAISS 与 BM25 索引。

        Returns:
            若找到并成功删除返回 True，否则返回 False。
        """
        before_count = len(self._documents_meta)
        self._documents_meta = [
            d for d in self._documents_meta if d.get("doc_id") != doc_id
        ]
        if len(self._documents_meta) == before_count:
            return False

        # 过滤掉被删除文档的所有分块
        self._all_chunks = [
            c for c in self._all_chunks if str(c.metadata.get("doc_id", "")) != doc_id
        ]

        if not self._all_chunks:
            self.clear_all_documents()
            return True

        # 使用剩余分块重建 FAISS 与 BM25 索引
        if self.embeddings is not None:
            try:
                self.vectorstore = FAISS.from_documents(self._all_chunks, self.embeddings)
            except Exception:
                self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
                    self._all_chunks
                )
        else:
            self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
                self._all_chunks
            )

        self._rebuild_bm25()
        self.save_to_disk()
        return True

    def clear_all_documents(self) -> None:
        """清空当前会话的全部文档、向量索引、BM25 索引与磁盘缓存目录。"""
        self.vectorstore = None
        self.embeddings = None
        self._documents_meta = []
        self._all_chunks = []
        self._bm25_index = None

        path = self._persist_path()
        if os.path.isdir(path):
            shutil.rmtree(path, ignore_errors=True)

    # ------------------------------------------------------------------
    # 核心检索接口（兼容原方法 + 新增混合检索）
    # ------------------------------------------------------------------

    def create_from_documents(self, documents: list[Document]) -> int:
        """
        兼容旧接口：用给定分块重建当前会话向量库并持久化。
        """
        self.vectorstore, self.embeddings = self._build_faiss_with_fallback(documents)
        self._all_chunks = list(documents)
        self._rebuild_bm25()
        self.save_to_disk()
        return len(documents)

    def _vector_search_with_scores(
        self,
        query: str,
        k: int,
        doc_ids: set[str] | None = None,
    ) -> list[tuple[Document, float]]:
        """
        执行 FAISS 向量检索并将 L2 距离转换为 [0, 1] 归一化相似度分数（1 / (1 + dist)）。
        若指定了 `doc_ids`，适当扩大召回倍数后按文档 ID 精确过滤。
        """
        if self.vectorstore is None:
            return []

        fetch_k = max(k * 4, 16) if doc_ids else max(k * 2, 8)
        try:
            raw_hits = self.vectorstore.similarity_search_with_score(query, k=fetch_k)
        except Exception as exc:
            if not self._all_chunks:
                raise
            logger.warning(
                "FAISS vector search failed (%s); auto-rebuilding session index with active embeddings",
                exc,
            )
            self.vectorstore, self.embeddings = self._build_faiss_with_fallback(
                self._all_chunks
            )
            self.save_to_disk()
            raw_hits = self.vectorstore.similarity_search_with_score(query, k=fetch_k)

        filtered: list[tuple[Document, float]] = []
        for doc, distance in raw_hits:
            if doc_ids is not None:
                if str(doc.metadata.get("doc_id", "")) not in doc_ids:
                    continue
            # FAISS L2 distance 越小越相似，转为 (0, 1] 区间相似度分数便于展示
            similarity = 1.0 / (1.0 + max(0.0, float(distance)))
            filtered.append((doc, round(similarity, 4)))
            if len(filtered) >= k * 2:
                break
        return filtered

    def hybrid_search(
        self,
        query: str,
        k: int | None = None,
        retrieval_mode: str = "hybrid",
        doc_ids: list[str] | None = None,
    ) -> list[Document]:
        """
        执行多模式检索：
        - `hybrid`（默认）：FAISS 向量检索 + BM25 关键词检索，经 RRF 融合排序
        - `vector`：仅 FAISS 稠密向量检索
        - `bm25`：仅 BM25 稀疏关键词检索

        Args:
            query: 用户查询文本
            k: 最终返回分块数量
            retrieval_mode: 检索模式（hybrid / vector / bm25）
            doc_ids: 可选文档 ID 过滤列表；为空时检索当前会话全部文档
        """
        if self.vectorstore is None and self._bm25_index is None:
            raise ValueError("Knowledge base is empty. Please upload at least one document first.")

        top_k = k or self.settings.retrieval_k
        mode = (retrieval_mode or "hybrid").lower().strip()
        allowed_ids = {d.strip() for d in doc_ids if d and d.strip()} if doc_ids else None

        # 方案 2 多语言自动隔离：当候选文档中同时存在中文(zh)与英文(en)独立文档时，
        # 按用户提问语种自动限定只检索对应语言的文档，避免溯源混出异语种原文。
        query_lang = "zh" if any("\u4e00" <= ch <= "\u9fff" for ch in (query or "")) else "en"
        candidate_metas = [
            d
            for d in self._documents_meta
            if allowed_ids is None or str(d.get("doc_id", "")) in allowed_ids
        ]
        langs_present = {
            str(d.get("lang", ""))
            for d in candidate_metas
            if d.get("lang") in ("zh", "en")
        }
        if len(langs_present) > 1 and query_lang in langs_present:
            same_lang_ids = {
                str(d.get("doc_id", ""))
                for d in candidate_metas
                if d.get("lang") == query_lang
            }
            if same_lang_ids:
                allowed_ids = same_lang_ids

        vector_hits: list[tuple[Document, float]] = []
        bm25_hits: list[tuple[Document, float]] = []

        if mode in ("hybrid", "vector") and self.vectorstore is not None:
            vector_hits = self._vector_search_with_scores(
                query, k=top_k, doc_ids=allowed_ids
            )

        if mode in ("hybrid", "bm25") and self._bm25_index is not None:
            bm25_hits = self._bm25_index.search(
                query, k=max(top_k * 2, 8), doc_ids=allowed_ids
            )

        # 如果 BM25 无命中且指定了 bm25 模式，回退到向量检索以保证基础可用性
        if mode == "bm25" and not bm25_hits and self.vectorstore is not None:
            vector_hits = self._vector_search_with_scores(
                query, k=top_k, doc_ids=allowed_ids
            )

        return fuse_rrf(vector_hits=vector_hits, bm25_hits=bm25_hits, k=top_k)

    def similarity_search(self, query: str, k: int | None = None) -> list[Document]:
        """兼容旧接口：默认走混合检索返回最相关文档。"""
        return self.hybrid_search(query=query, k=k, retrieval_mode="hybrid")

    def get_retriever(self, k: int | None = None):
        """兼容旧接口：返回 LangChain Retriever。"""
        if self.vectorstore is None:
            raise ValueError("Vector store not initialized. Upload a document first.")
        k = k or self.settings.retrieval_k
        return self.vectorstore.as_retriever(search_kwargs={"k": k})

    @property
    def is_ready(self) -> bool:
        """检查当前会话知识库是否已加载至少一份文档。"""
        return self.vectorstore is not None or bool(self._all_chunks)

    def clear(self) -> None:
        """清空当前会话内存与磁盘索引。"""
        self.clear_all_documents()
