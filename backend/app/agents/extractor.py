"""
Extractor Agent（混合检索召回代理）

作为 7-Agent RAG 流水线的第一步，根据请求指定的检索模式
（`hybrid` / `vector` / `bm25`）与文档过滤范围（`doc_ids`），
从会话知识库中召回最相关的文本分块。
"""

from typing import Any

from langchain_core.documents import Document

from ..services.vector_store import VectorStoreService
from .base_agent import BaseAgent


class ExtractorAgent(BaseAgent):
    """
    负责从知识库执行向量 / BM25 / 混合检索的代理。
    """

    def __init__(self, vector_service: VectorStoreService, k: int = 4):
        super().__init__(
            name="extractor",
            description="Retrieves relevant document chunks via hybrid (BM25 + FAISS RRF) search",
        )
        self.vector_service = vector_service
        self.k = k

    def process(self, input_data: str, context: dict[str, Any]) -> list[Document]:
        """
        执行检索并将关键统计写入共享上下文，供后续 Analyzer / Assembler 使用。
        """
        question = input_data
        k = context.get("retrieval_k", self.k)
        retrieval_mode = context.get("retrieval_mode", "hybrid")
        doc_ids = context.get("doc_ids")

        # 优先调用支持多模式与 doc_ids 过滤的混合检索方法；若为旧版 mock 则降级调用 similarity_search
        if hasattr(self.vector_service, "hybrid_search"):
            chunks = self.vector_service.hybrid_search(
                query=question,
                k=k,
                retrieval_mode=retrieval_mode,
                doc_ids=doc_ids,
            )
        else:
            chunks = self.vector_service.similarity_search(question, k=k)

        context["retrieved_chunks"] = len(chunks)
        context["retrieval_mode"] = retrieval_mode
        context["chunk_sources"] = [
            chunk.metadata.get("page", "N/A") for chunk in chunks
        ]
        return chunks
