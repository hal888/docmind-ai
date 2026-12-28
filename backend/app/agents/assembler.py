"""
Assembler Agent（结果组装与中英文原文溯源代理）

位于 7-Agent 流水线最后一步（Validator 之后）：
1. 使用中英文混合分词器（tokenize_multilingual）计算最终回答与候选分块的词元重合度，
   解决原版仅匹配 4 字母英文单词导致中文溯源不准的问题。
2. 生成结构化的 `source_details`（文件名、页码、原文摘要、RRF/向量/BM25 得分与召回通道），
   同时保留简版 `sources: list[str]` 以保持向后兼容。
3. 汇总各阶段核心遥测数据，支撑前端“检索调试面板”。
"""

from typing import Any

from langchain_core.documents import Document

from ..services.hybrid_retriever import tokenize_multilingual
from .base_agent import BaseAgent


class AssemblerAgent(BaseAgent):
    """
    负责将校验后的答案组装为结构化 API 响应字典。
    """

    def __init__(self):
        super().__init__(
            name="assembler",
            description="Packages the validated answer, structured citations, and trace metadata",
        )

    @staticmethod
    def _tokenize(text: str) -> set[str]:
        """复用支持中英文混合的分词器提取有效词元集合。"""
        return set(tokenize_multilingual(text))

    @staticmethod
    def _build_snippet(content: str, max_len: int = 240) -> str:
        """压缩多余空白并截断为适合溯源卡片展示的干净摘要。"""
        cleaned = " ".join(content.split())
        if len(cleaned) <= max_len:
            return cleaned
        return cleaned[:max_len].rstrip() + "…"

    def _build_source_details(
        self,
        answer: str,
        optimized_chunks: list[Document],
        max_items: int = 4,
    ) -> list[dict[str, Any]]:
        """
        结合答案词元重合度与 RRF 检索得分对候选分块排序，生成可视化溯源卡片列表。
        """
        if not optimized_chunks:
            return []

        answer_tokens = self._tokenize(answer)
        scored_docs: list[tuple[float, float, float, Document]] = []

        for doc in optimized_chunks:
            # 计算答案与该分块的词元重合率（支持中英文）
            overlap_score = 0.0
            if answer_tokens:
                chunk_tokens = self._tokenize(doc.page_content)
                if chunk_tokens:
                    overlap_score = len(answer_tokens.intersection(chunk_tokens)) / max(
                        1, len(answer_tokens)
                    )

            rrf_score = float(doc.metadata.get("rrf_score") or 0.0)
            bm25_score = float(doc.metadata.get("bm25_score") or 0.0)
            # 综合得分：优先以答案词元重合度为核心（反映 LLM 真正引用了哪一段），辅以 RRF 排名分
            combined = (overlap_score * 2.0) + (rrf_score * 10.0)
            scored_docs.append((combined, overlap_score, bm25_score, doc))

        scored_docs.sort(key=lambda item: item[0], reverse=True)

        top_overlap = max((item[1] for item in scored_docs), default=0.0)
        top_bm25 = max((item[2] for item in scored_docs), default=0.0)

        details: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, str, str]] = set()

        for rank, (_, overlap_score, bm25_score, doc) in enumerate(scored_docs):
            # 溯源相关性剪枝：第一名始终保留；其余分块必须与最终回答有实质重合，
            # 剔除 Top-K 凑数召回的无关跨文档噪音（如问物流时混入的烘焙文档）。
            if rank > 0:
                min_required_overlap = max(0.12, top_overlap * 0.45)
                if top_overlap > 0 and overlap_score < min_required_overlap:
                    continue
                if top_bm25 >= 20.0 and bm25_score < top_bm25 * 0.15 and overlap_score < 0.28:
                    continue

            meta = doc.metadata or {}
            doc_id = str(meta.get("doc_id", ""))
            file_name = str(meta.get("source_file", "Document"))
            page = str(meta.get("page", "N/A"))
            snippet = self._build_snippet(doc.page_content)

            dedup_key = (file_name, page, snippet[:40])
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)

            details.append(
                {
                    "doc_id": doc_id,
                    "file_name": file_name,
                    "page": page,
                    "snippet": snippet,
                    "full_content": doc.page_content,
                    "rrf_score": meta.get("rrf_score"),
                    "vector_score": meta.get("vector_score"),
                    "bm25_score": meta.get("bm25_score"),
                    "retrieval_source": str(meta.get("retrieval_source", "hybrid")),
                }
            )
            if len(details) >= max_items:
                break

        return details

    def process(self, input_data: str, context: dict[str, Any]) -> dict[str, Any]:
        """
        组装最终输出字典（answer, model_used, sources, source_details, pipeline_info）。
        """
        answer = input_data

        sources: list[str] | None = None
        source_details: list[dict[str, Any]] | None = None

        if context.get("include_sources"):
            optimized_chunks = context.get("optimized_chunks", [])
            if isinstance(optimized_chunks, list) and optimized_chunks and isinstance(
                optimized_chunks[0], Document
            ):
                source_details = self._build_source_details(
                    answer=answer,
                    optimized_chunks=optimized_chunks,
                )
                # 简版 sources 保留 "文件名 · P页码" 或纯页码格式，兼容旧展示与导出
                sources = list(
                    dict.fromkeys(
                        f"{d['file_name']} (P.{d['page']})"
                        if d["file_name"] and d["file_name"] != "Document"
                        else str(d["page"])
                        for d in source_details
                    )
                )
            else:
                sources = list(
                    dict.fromkeys(str(p) for p in context.get("chunk_sources", []))
                )

        pipeline_info = {
            "retrieval_mode": context.get("retrieval_mode", "hybrid"),
            "retrieved_chunks": context.get("retrieved_chunks", 0),
            "filtered_chunks": context.get("filtered_chunks", 0),
            "optimizer_output_chunks": context.get("optimizer_output_chunks", 0),
            "validation_passed": context.get("validation_passed", True),
            "is_uncertain": context.get("is_uncertain_answer", False),
        }

        result: dict[str, Any] = {
            "answer": answer,
            "model_used": context.get("model_used"),
            "sources": sources,
            "source_details": source_details,
            "pipeline_info": pipeline_info,
        }

        context["assembler_done"] = True
        return result
