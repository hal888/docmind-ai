"""
7-Agent RAG 编排流水线（AgentPipeline）

按顺序串联 7 个职责单一的 Agent：
  1. Extractor    – 混合检索召回（BM25 + FAISS RRF / 纯向量 / 纯关键词）
  2. Analyzer     – 低质量与重复片段过滤
  3. Preprocessor – 文本规范化与清洗
  4. Optimizer    – 相关性排序与 Token 预算裁剪
  5. Synthesizer  – 多厂商容灾 LLM 答案生成
  6. Validator    – 答案长度与不确定性校验
  7. Assembler    – 中英文原文溯源与结构化追踪打包
"""

from dataclasses import dataclass, field
from typing import Any

from langchain_core.documents import Document

from ..config import get_settings
from ..services.llm_service import LLMService
from ..services.vector_store import VectorStoreService
from .analyzer import AnalyzerAgent
from .assembler import AssemblerAgent
from .base_agent import AgentResult, BaseAgent
from .extractor import ExtractorAgent
from .optimizer import OptimizerAgent
from .preprocessor import PreprocessorAgent
from .synthesizer import SynthesizerAgent
from .validator import ValidatorAgent

# 防幻觉兜底回复文案（拒绝胡编并清晰引导转人工客服）
LOW_CONFIDENCE_FALLBACK_EN = (
    "I couldn't find verified information in our knowledge base with sufficient confidence "
    "to answer this question accurately. To avoid giving inaccurate policy or product commitments, "
    "please click **Contact Human** below to connect with our support team."
)
LOW_CONFIDENCE_FALLBACK_ZH = (
    "抱歉，知识库中未检索到足够高相关度的原文依据。为避免提供不准确的政策或产品承诺，系统已开启防幻觉保护并拒绝猜测，"
    "请点击下方 **转人工客服（Contact Human）** 提交工单，由人工专员为您核实解答。"
)


def _contains_cjk(text: str) -> bool:
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


def build_low_confidence_reply(question: str) -> str:
    """按用户提问语言返回对应的防幻觉兜底回复。"""
    return LOW_CONFIDENCE_FALLBACK_ZH if _contains_cjk(question) else LOW_CONFIDENCE_FALLBACK_EN


def evaluate_retrieval_confidence(
    chunks: list[Document],
    retrieval_mode: str,
    threshold: float,
) -> tuple[bool, float | None]:
    """
    评估召回片段的最高相关性得分是否满足防幻觉阈值。

    Returns:
        (is_low_confidence, max_similarity_score)
    """
    if not chunks:
        return True, 0.0

    vector_scores: list[float] = []
    bm25_scores: list[float] = []
    for c in chunks:
        meta = c.get("metadata", {}) if isinstance(c, dict) else (getattr(c, "metadata", None) or {})
        if not isinstance(meta, dict):
            continue
        vs = meta.get("vector_score")
        bs = meta.get("bm25_score")
        if isinstance(vs, (int, float)):
            vector_scores.append(float(vs))
        if isinstance(bs, (int, float)):
            bm25_scores.append(float(bs))

    max_vec = max(vector_scores) if vector_scores else None
    max_bm25 = max(bm25_scores) if bm25_scores else None

    # 阈值为 0 时表示关闭防幻觉熔断
    if threshold <= 0:
        return False, round(max_vec, 4) if max_vec is not None else None

    if retrieval_mode == "bm25":
        if max_bm25 is not None and max_bm25 <= 0.0:
            return True, 0.0
        return False, round(min(1.0, (max_bm25 or 0.0) / 5.0), 4) if max_bm25 is not None else None

    if max_vec is not None:
        # 混合检索中若 BM25 有明确高分命中（如精确 SKU / 专有名词），允许放行
        strong_bm25_hit = retrieval_mode == "hybrid" and (max_bm25 or 0.0) >= 1.5
        if max_vec < threshold and not strong_bm25_hit:
            return True, round(max_vec, 4)
        return False, round(max_vec, 4)

    return False, None


@dataclass
class PipelineResult:
    """
    流水线完整执行结果。
    """

    success: bool
    answer: str | None = None
    model_used: str | None = None
    processing_time: float = 0.0
    retrieval_ms: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    max_similarity: float | None = None
    low_confidence: bool = False
    needs_human_handoff: bool = False
    handoff_reason: str | None = None
    agent_results: list[AgentResult] = field(default_factory=list)
    context: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    sources: list[str] | None = None
    source_details: list[dict[str, Any]] | None = None
    pipeline_trace: dict[str, Any] | None = None


def build_pipeline_trace(
    results: list[AgentResult],
    context: dict[str, Any],
    total_ms: float,
    model_used: str | None = None,
) -> dict[str, Any]:
    """
    将各 Agent 执行记录与上下文指标汇总为前端调试面板所需的 `pipeline_trace` 字典。
    """
    steps: list[dict[str, Any]] = []
    for res in results:
        agent_name = str((res.metadata or {}).get("agent", "agent"))
        summary = ""
        if agent_name == "extractor":
            summary = f"{context.get('retrieved_chunks', 0)} chunks ({context.get('retrieval_mode', 'hybrid')})"
        elif agent_name == "analyzer":
            summary = f"{context.get('filtered_chunks', 0)} kept"
        elif agent_name == "optimizer":
            summary = f"{context.get('optimizer_output_chunks', 0)} in budget"
        elif agent_name == "synthesizer":
            summary = model_used or str(context.get("model_used") or "LLM")
        elif agent_name == "validator":
            summary = "passed" if context.get("validation_passed", True) else "flagged"
        elif agent_name == "assembler":
            summary = "packaged"

        steps.append(
            {
                "agent": agent_name,
                "success": res.success,
                "duration_ms": round(float(res.duration_ms), 2),
                "summary": summary,
            }
        )

    return {
        "retrieval_mode": context.get("retrieval_mode", "hybrid"),
        "model_used": model_used or context.get("model_used"),
        "total_ms": round(float(total_ms), 2),
        "retrieval_ms": round(float(context.get("retrieval_ms", 0.0)), 2),
        "retrieved_chunks": int(context.get("retrieved_chunks", 0)),
        "filtered_chunks": int(context.get("filtered_chunks", 0)),
        "optimized_chunks": int(context.get("optimizer_output_chunks", 0)),
        "validation_passed": bool(context.get("validation_passed", True)),
        "is_uncertain": bool(context.get("is_uncertain_answer", False)),
        "prompt_tokens": int(context.get("prompt_tokens", 0)),
        "completion_tokens": int(context.get("completion_tokens", 0)),
        "total_tokens": int(context.get("total_tokens", 0)),
        "estimated_cost_usd": float(context.get("estimated_cost_usd", 0.0)),
        "max_similarity": context.get("max_similarity"),
        "low_confidence": bool(context.get("low_confidence", False)),
        "needs_human_handoff": bool(context.get("needs_human_handoff", False)),
        "handoff_reason": context.get("handoff_reason"),
        "steps": steps,
    }


class AgentPipeline:
    """
    编排 7 个 Agent 完成端到端 RAG 问答。
    """

    def __init__(
        self,
        vector_service: VectorStoreService,
        llm_service: LLMService,
        retrieval_k: int = 4,
    ):
        self.vector_service = vector_service
        self.llm_service = llm_service
        self.retrieval_k = retrieval_k

        self.extractor = ExtractorAgent(vector_service, k=retrieval_k)
        self.analyzer = AnalyzerAgent()
        self.preprocessor = PreprocessorAgent()
        self.optimizer = OptimizerAgent()
        self.synthesizer = SynthesizerAgent(llm_service)
        self.validator = ValidatorAgent()
        self.assembler = AssemblerAgent()

    @staticmethod
    def _fail(
        error: str,
        results: list[AgentResult],
        total_ms: float,
        context: dict[str, Any],
    ) -> PipelineResult:
        """构建错误返回结果。"""
        return PipelineResult(
            success=False,
            error=error,
            agent_results=results,
            processing_time=total_ms / 1000,
            context=context,
        )

    def _step(
        self,
        agent: BaseAgent,
        data: Any,
        context: dict[str, Any],
        results: list[AgentResult],
    ):
        """执行单个 Agent 步骤并记录耗时。"""
        result = agent.execute(data, context)
        results.append(result)
        return result.success, result.data, result.duration_ms, result.error

    def run(
        self,
        question: str,
        model: str | None = None,
        include_sources: bool = False,
        retrieval_mode: str = "hybrid",
        doc_ids: list[str] | None = None,
    ) -> PipelineResult:
        """
        同步执行完整 7 步 RAG 流水线（供 `POST /ask` 使用）。
        """
        context: dict[str, Any] = {
            "question": question,
            "model": model,
            "include_sources": include_sources,
            "retrieval_k": self.retrieval_k,
            "retrieval_mode": retrieval_mode,
            "doc_ids": doc_ids,
        }
        results: list[AgentResult] = []
        total_ms = 0.0

        try:
            # 1 ── Extractor
            ok, chunks, ms, err = self._step(self.extractor, question, context, results)
            total_ms += ms
            context["retrieval_ms"] = round(float(ms), 2)
            if not ok:
                return self._fail(err or "Extractor failed", results, total_ms, context)

            # 2 ── Analyzer
            ok, filtered, ms, err = self._step(self.analyzer, chunks, context, results)
            total_ms += ms
            if not ok:
                return self._fail(err or "Analyzer failed", results, total_ms, context)

            # 3 ── Preprocessor
            ok, cleaned, ms, err = self._step(self.preprocessor, filtered, context, results)
            total_ms += ms
            if not ok:
                return self._fail(err or "Preprocessor failed", results, total_ms, context)

            # 4 ── Optimizer
            ok, optimised_pair, ms, err = self._step(
                self.optimizer, (question, cleaned), context, results
            )
            total_ms += ms
            if not ok:
                return self._fail(err or "Optimizer failed", results, total_ms, context)

            # 4.5 ── 防幻觉相似度守门：检索相关性低于阈值时拒绝调用 LLM 胡编，直接引导转人工
            _, optimised_chunks = optimised_pair
            threshold = get_settings().min_similarity_threshold
            low_conf, max_sim = evaluate_retrieval_confidence(
                optimised_chunks, retrieval_mode, threshold
            )
            context["max_similarity"] = max_sim
            context["low_confidence"] = low_conf

            if low_conf:
                answer = build_low_confidence_reply(question)
                context["model_used"] = "guardrail/anti-hallucination"
                context["needs_human_handoff"] = True
                context["handoff_reason"] = "low_similarity"
                context["prompt_tokens"] = 0
                context["completion_tokens"] = 0
                context["total_tokens"] = 0
                context["estimated_cost_usd"] = 0.0
                results.append(
                    AgentResult(
                        success=True,
                        data=answer,
                        duration_ms=0.1,
                        metadata={"agent": "synthesizer"},
                    )
                )
            else:
                # 5 ── Synthesizer
                ok, answer, ms, err = self._step(self.synthesizer, optimised_pair, context, results)
                total_ms += ms
                if not ok:
                    return self._fail(err or "Synthesizer failed", results, total_ms, context)

            # 6 ── Validator
            ok, validated, ms, err = self._step(self.validator, answer, context, results)
            total_ms += ms
            if not ok:
                return self._fail(err or "Validator failed", results, total_ms, context)

            # 7 ── Assembler
            ok, assembled, ms, err = self._step(self.assembler, validated, context, results)
            total_ms += ms
            if not ok:
                return self._fail(err or "Assembler failed", results, total_ms, context)

            model_used = assembled.get("model_used") or context.get("model_used")
            trace = build_pipeline_trace(
                results=results,
                context=context,
                total_ms=total_ms,
                model_used=model_used,
            )

            return PipelineResult(
                success=True,
                answer=assembled.get("answer"),
                model_used=model_used,
                processing_time=total_ms / 1000,
                retrieval_ms=float(context.get("retrieval_ms", 0.0)),
                prompt_tokens=int(context.get("prompt_tokens", 0)),
                completion_tokens=int(context.get("completion_tokens", 0)),
                total_tokens=int(context.get("total_tokens", 0)),
                estimated_cost_usd=float(context.get("estimated_cost_usd", 0.0)),
                max_similarity=context.get("max_similarity"),
                low_confidence=bool(context.get("low_confidence", False)),
                needs_human_handoff=bool(context.get("needs_human_handoff", False)),
                handoff_reason=context.get("handoff_reason"),
                agent_results=results,
                context=context,
                sources=assembled.get("sources"),
                source_details=assembled.get("source_details"),
                pipeline_trace=trace,
            )

        except Exception as e:
            return PipelineResult(
                success=False,
                error=str(e),
                agent_results=results,
                processing_time=total_ms / 1000,
                context=context,
            )
