"""
问答与流式推理路由（Chat Routes）

提供接口：
- `POST /ask`：同步执行 7-Agent 混合检索 RAG 流水线，返回答案、结构化溯源卡片与调试追踪
- `POST /ask/stream`：SSE 流式问答，逐 Token 输出并在 `done` 事件附带 `source_details` 与 `pipeline_trace`
"""

import json
import logging
import threading
import time
from collections.abc import AsyncGenerator

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse

from ..agents.base_agent import AgentResult
from ..agents.pipeline import (
    AgentPipeline,
    build_low_confidence_reply,
    build_pipeline_trace,
    evaluate_retrieval_confidence,
)
from ..config import get_settings
from ..models import AnswerResponse, PipelineTrace, QuestionRequest, SourceDetail
from ..services.ip_rate_limit import check_ask_rate_limit
from ..services.llm_service import LLMService
from ..services.support_store import get_support_store
from ..services.usage_counters import increment_chat_completions
from ..services.vector_store import VectorStoreService
from ..services.webhook_notifier import maybe_send_budget_alert
from .upload import get_vector_service, require_session_id

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Chat"])

# 全局 LLM 服务单例
_llm_service: LLMService | None = None


def get_llm_service() -> LLMService:
    """获取 LLM 服务依赖。"""
    global _llm_service
    if _llm_service is None:
        _llm_service = LLMService()
    return _llm_service


def set_llm_service(llm_service: LLMService):
    """在应用启动时注入 LLM 服务单例。"""
    global _llm_service
    _llm_service = llm_service


def _trigger_budget_alert_async() -> None:
    """在后台守护线程中检测 80% 预算阈值并发送预警，不阻塞正常问答响应。"""
    def _runner() -> None:
        try:
            maybe_send_budget_alert()
        except Exception as exc:
            logger.warning("Budget alert check failed: %s", exc)

    threading.Thread(target=_runner, daemon=True).start()


@router.post("/ask", response_model=AnswerResponse)
async def ask_question(
    request: QuestionRequest,
    session_id: str = Depends(require_session_id),
    _: None = Depends(check_ask_rate_limit),
    vector_service: VectorStoreService = Depends(get_vector_service),
    llm_service: LLMService = Depends(get_llm_service),
):
    """
    基于已上传的知识库文档执行 7-Agent 混合检索问答（JSON 响应）。
    """
    if not vector_service.is_ready:
        raise HTTPException(
            status_code=400,
            detail="No documents loaded. Please upload a document first.",
        )

    try:
        pipeline = AgentPipeline(vector_service, llm_service)
        result = pipeline.run(
            question=request.question,
            model=request.model,
            include_sources=request.include_sources,
            retrieval_mode=request.retrieval_mode,
            doc_ids=request.doc_ids,
        )

        if not result.success:
            raise HTTPException(
                status_code=500,
                detail=result.error or "Failed to generate answer",
            )

        increment_chat_completions()

        # 写入 SQLite 会话日志，支撑后台成本监控与 AI 解决率统计
        try:
            get_support_store().record_chat_log(
                session_id=session_id,
                question=request.question,
                answer=result.answer or "",
                model_used=result.model_used,
                retrieval_mode=request.retrieval_mode,
                retrieval_ms=result.retrieval_ms,
                total_ms=round(result.processing_time * 1000, 2),
                prompt_tokens=result.prompt_tokens,
                completion_tokens=result.completion_tokens,
                total_tokens=result.total_tokens,
                estimated_cost_usd=result.estimated_cost_usd,
                max_similarity=result.max_similarity,
                needs_human_handoff=result.needs_human_handoff,
                handoff_reason=result.handoff_reason,
            )
            _trigger_budget_alert_async()
        except Exception as log_exc:
            logger.warning("Failed to persist chat log: %s", log_exc)

        source_details = (
            [SourceDetail(**item) for item in result.source_details]
            if result.source_details
            else None
        )
        pipeline_trace = (
            PipelineTrace(**result.pipeline_trace)
            if result.pipeline_trace
            else None
        )

        return AnswerResponse(
            answer=result.answer or "",
            model_used=result.model_used,
            processing_time=result.processing_time,
            retrieval_ms=result.retrieval_ms,
            prompt_tokens=result.prompt_tokens,
            completion_tokens=result.completion_tokens,
            total_tokens=result.total_tokens,
            estimated_cost_usd=result.estimated_cost_usd,
            max_similarity=result.max_similarity,
            low_confidence=result.low_confidence,
            needs_human_handoff=result.needs_human_handoff,
            handoff_reason=result.handoff_reason,
            sources=result.sources,
            source_details=source_details,
            pipeline_trace=pipeline_trace,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Error processing question")
        raise HTTPException(
            status_code=500,
            detail=f"Error processing question: {str(e)}",
        ) from e


# ---------------------------------------------------------------------------
# SSE 流式问答实现
# ---------------------------------------------------------------------------


async def _stream_pipeline(
    question: str,
    model: str | None,
    include_sources: bool,
    vector_service: VectorStoreService,
    llm_service: LLMService,
    retrieval_mode: str = "hybrid",
    doc_ids: list[str] | None = None,
    session_id: str = "anonymous",
) -> AsyncGenerator[str, None]:
    """
    按阶段执行 7-Agent 流水线并通过 SSE 推送事件：
    - `status`: 各阶段进度提示
    - `token`: Synthesizer 实时生成的增量文本
    - `done`: 最终元数据（model_used、processing_time、sources、source_details、pipeline_trace）
    - `error`: 异常信息
    """
    start = time.time()

    def sse(event: str, data: dict) -> str:
        return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"

    yield sse("status", {"stage": "starting", "message": "Pipeline started"})

    try:
        pipeline = AgentPipeline(vector_service, llm_service)

        context: dict = {
            "question": question,
            "model": model,
            "include_sources": include_sources,
            "retrieval_k": pipeline.retrieval_k,
            "retrieval_mode": retrieval_mode,
            "doc_ids": doc_ids,
        }
        results: list[AgentResult] = []
        total_ms = 0.0

        # 1) Extractor（混合检索）
        ok, chunks, ms, err = pipeline._step(pipeline.extractor, question, context, results)
        total_ms += ms
        context["retrieval_ms"] = round(float(ms), 2)
        if not ok:
            yield sse("error", {"message": err or "Extractor failed"})
            return

        # 2) Analyzer（去重与质量过滤）
        ok, filtered, ms, err = pipeline._step(pipeline.analyzer, chunks, context, results)
        total_ms += ms
        if not ok:
            yield sse("error", {"message": err or "Analyzer failed"})
            return

        # 3) Preprocessor（文本清洗）
        ok, cleaned, ms, err = pipeline._step(
            pipeline.preprocessor, filtered, context, results
        )
        total_ms += ms
        if not ok:
            yield sse("error", {"message": err or "Preprocessor failed"})
            return

        # 4) Optimizer（重排与预算裁剪）
        ok, optimised_pair, ms, err = pipeline._step(
            pipeline.optimizer, (question, cleaned), context, results
        )
        total_ms += ms
        if not ok:
            yield sse("error", {"message": err or "Optimizer failed"})
            return

        # 5) 防幻觉相似度守门 + Synthesizer（真实 LLM 流式输出）
        stream_question, optimised_chunks = optimised_pair
        threshold = get_settings().min_similarity_threshold
        low_conf, max_sim = evaluate_retrieval_confidence(
            optimised_chunks, retrieval_mode, threshold
        )
        context["max_similarity"] = max_sim
        context["low_confidence"] = low_conf

        synth_start = time.time()
        answer = ""
        model_used = None

        if low_conf:
            # 低于相似度阈值：拒绝胡编，直接输出安全兜底提示并引导转人工（零 LLM 费用）
            answer = build_low_confidence_reply(question)
            model_used = "guardrail/anti-hallucination"
            context["needs_human_handoff"] = True
            context["handoff_reason"] = "low_similarity"
            context["prompt_tokens"] = 0
            context["completion_tokens"] = 0
            context["total_tokens"] = 0
            context["estimated_cost_usd"] = 0.0
            yield sse("token", {"content": answer})
        else:
            async for event in llm_service.stream_answer_with_failover(
                question=stream_question,
                context_docs=optimised_chunks,
                model=model,
            ):
                if event.get("type") == "token":
                    content = event.get("content", "")
                    answer += content
                    yield sse("token", {"content": content})
                elif event.get("type") == "complete":
                    model_used = event.get("model_used")
                    usage = event.get("usage") or {}
                    context["prompt_tokens"] = int(usage.get("prompt_tokens", 0))
                    context["completion_tokens"] = int(usage.get("completion_tokens", 0))
                    context["total_tokens"] = int(usage.get("total_tokens", 0))
                    context["estimated_cost_usd"] = float(
                        usage.get("estimated_cost_usd", 0.0)
                    )

        synth_ms = (time.time() - synth_start) * 1000
        total_ms += synth_ms
        results.append(
            AgentResult(
                success=True,
                data=answer,
                duration_ms=synth_ms,
                metadata={"agent": "synthesizer"},
            )
        )
        context["model_used"] = model_used
        context["answer_length"] = len(answer)

        # 6) Validator（答案质量校验）
        ok, validated, ms, err = pipeline._step(pipeline.validator, answer, context, results)
        total_ms += ms
        if not ok:
            yield sse("error", {"message": err or "Validator failed"})
            return

        # 7) Assembler（结构化溯源打包）
        ok, assembled, ms, err = pipeline._step(
            pipeline.assembler, validated, context, results
        )
        total_ms += ms
        if not ok:
            yield sse("error", {"message": err or "Assembler failed"})
            return

        increment_chat_completions()

        resolved_model = assembled.get("model_used") or context.get("model_used")
        trace = build_pipeline_trace(
            results=results,
            context=context,
            total_ms=total_ms,
            model_used=resolved_model,
        )

        # 持久化本次流式会话日志
        try:
            get_support_store().record_chat_log(
                session_id=session_id,
                question=question,
                answer=answer,
                model_used=resolved_model,
                retrieval_mode=retrieval_mode,
                retrieval_ms=float(context.get("retrieval_ms", 0.0)),
                total_ms=round(total_ms, 2),
                prompt_tokens=int(context.get("prompt_tokens", 0)),
                completion_tokens=int(context.get("completion_tokens", 0)),
                total_tokens=int(context.get("total_tokens", 0)),
                estimated_cost_usd=float(context.get("estimated_cost_usd", 0.0)),
                max_similarity=context.get("max_similarity"),
                needs_human_handoff=bool(context.get("needs_human_handoff", False)),
                handoff_reason=context.get("handoff_reason"),
            )
            _trigger_budget_alert_async()
        except Exception as log_exc:
            logger.warning("Failed to persist streamed chat log: %s", log_exc)

        # 发送最终元数据事件（包含结构化溯源、成本监控、防幻觉转人工标识与调试追踪）
        yield sse(
            "done",
            {
                "model_used": resolved_model,
                "processing_time": round(total_ms / 1000, 3)
                if total_ms > 0
                else round(time.time() - start, 3),
                "retrieval_ms": float(context.get("retrieval_ms", 0.0)),
                "prompt_tokens": int(context.get("prompt_tokens", 0)),
                "completion_tokens": int(context.get("completion_tokens", 0)),
                "total_tokens": int(context.get("total_tokens", 0)),
                "estimated_cost_usd": float(context.get("estimated_cost_usd", 0.0)),
                "max_similarity": context.get("max_similarity"),
                "low_confidence": bool(context.get("low_confidence", False)),
                "needs_human_handoff": bool(context.get("needs_human_handoff", False)),
                "handoff_reason": context.get("handoff_reason"),
                "sources": assembled.get("sources"),
                "source_details": assembled.get("source_details"),
                "pipeline_trace": trace,
            },
        )

    except Exception as exc:
        logger.exception("Streaming pipeline error")
        yield sse("error", {"message": str(exc)})


@router.post("/ask/stream")
async def ask_question_stream(
    request: QuestionRequest,
    session_id: str = Depends(require_session_id),
    _: None = Depends(check_ask_rate_limit),
    vector_service: VectorStoreService = Depends(get_vector_service),
    llm_service: LLMService = Depends(get_llm_service),
):
    """
    SSE 流式问答端点（支持混合检索模式与指定文档范围过滤）。
    """
    if not vector_service.is_ready:
        raise HTTPException(
            status_code=400,
            detail="No documents loaded. Please upload a document first.",
        )

    return StreamingResponse(
        _stream_pipeline(
            question=request.question,
            model=request.model,
            include_sources=request.include_sources,
            vector_service=vector_service,
            llm_service=llm_service,
            retrieval_mode=request.retrieval_mode,
            doc_ids=request.doc_ids,
            session_id=session_id,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
