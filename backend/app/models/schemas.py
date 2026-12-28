"""
Pydantic Schemas（前后端 API 数据契约）

定义 DocMind AI / 智析知识库 的所有请求与响应模型：
- 多文档知识库管理（DocumentItem, DocumentsListResponse）
- 混合检索参数（retrieval_mode: hybrid / vector / bm25, doc_ids 过滤）
- 可视化溯源卡片（SourceDetail）
- 7-Agent 检索调试追踪（PipelineTraceStep, PipelineTrace）
"""

from typing import Literal

from pydantic import BaseModel, Field

# ============================================================================
# 请求模型 (Request Models)
# ============================================================================


class QuestionRequest(BaseModel):
    """
    知识库问答请求体。

    Attributes:
        question: 用户自然语言问题
        model: 可选指定模型 ID（未指定则使用默认模型并支持多厂商容灾）
        include_sources: 是否返回原文溯源信息
        retrieval_mode: 检索模式（hybrid=BM25+FAISS混合 / vector=纯向量 / bm25=纯关键词）
        doc_ids: 可选文档 ID 列表；仅在指定文档范围内检索，为空则检索全部文档
    """

    question: str = Field(..., min_length=1, max_length=2000)
    model: str | None = None
    include_sources: bool = False
    retrieval_mode: Literal["hybrid", "vector", "bm25"] = "hybrid"
    doc_ids: list[str] | None = None


# ============================================================================
# 溯源与调试追踪模型 (Source Citation & Pipeline Trace Models)
# ============================================================================


class SourceDetail(BaseModel):
    """
    结构化原文溯源卡片数据，用于前端展示精确引用来源与打分依据。

    Attributes:
        doc_id: 来源文档唯一 ID
        file_name: 来源文件名（含扩展名）
        page: 页码或逻辑章节号
        snippet: 命中的原文摘要片段
        rrf_score: RRF 融合综合得分
        vector_score: 向量相似度得分（0~1）
        bm25_score: BM25 关键词匹配得分
        retrieval_source: 召回通道（hybrid / vector / bm25）
    """

    doc_id: str = ""
    file_name: str = "Unknown"
    page: str = "N/A"
    snippet: str = ""
    full_content: str = ""
    rrf_score: float | None = None
    vector_score: float | None = None
    bm25_score: float | None = None
    retrieval_source: str = "hybrid"


class PipelineTraceStep(BaseModel):
    """
    单个 Agent 阶段的执行追踪信息（供检索调试面板渲染耗时条与状态）。
    """

    agent: str
    success: bool = True
    duration_ms: float = 0.0
    summary: str = ""


class PipelineTrace(BaseModel):
    """
    单次问答的完整 7-Agent RAG 调试追踪与成本监控快照。
    """

    retrieval_mode: str = "hybrid"
    model_used: str | None = None
    total_ms: float = 0.0
    retrieval_ms: float = 0.0
    retrieved_chunks: int = 0
    filtered_chunks: int = 0
    optimized_chunks: int = 0
    validation_passed: bool = True
    is_uncertain: bool = False
    # 成本与防幻觉可观测指标
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    max_similarity: float | None = None
    low_confidence: bool = False
    needs_human_handoff: bool = False
    handoff_reason: str | None = None
    steps: list[PipelineTraceStep] = Field(default_factory=list)


# ============================================================================
# 多文档管理模型 (Multi-Document Knowledge Base Models)
# ============================================================================


class DocumentItem(BaseModel):
    """会话知识库中的单份文档元信息。"""

    doc_id: str
    file_name: str
    file_type: str = "pdf"
    file_size: int = 0
    total_pages: int = 1
    chunks_count: int = 0
    status: str = "indexed"
    uploaded_at: str = ""


class DocumentsListResponse(BaseModel):
    """当前会话已上传文档清单响应。"""

    documents: list[DocumentItem] = Field(default_factory=list)
    total_documents: int = 0
    total_chunks: int = 0


# ============================================================================
# 核心响应模型 (Core Response Models)
# ============================================================================


class AnswerResponse(BaseModel):
    """
    知识库问答响应体（兼容旧版 `sources`，新增结构化 `source_details`、`pipeline_trace`、成本监控与防幻觉转人工标识）。
    """

    answer: str
    model_used: str | None = None
    sources: list[str] | None = None
    source_details: list[SourceDetail] | None = None
    pipeline_trace: PipelineTrace | None = None
    processing_time: float | None = None
    retrieval_ms: float | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    max_similarity: float | None = None
    low_confidence: bool = False
    needs_human_handoff: bool = False
    handoff_reason: str | None = None


class UploadResponse(BaseModel):
    """
    文档上传与索引构建响应体。
    """

    message: str
    chunks_created: int
    file_name: str | None = None
    doc_id: str | None = None
    doc_ids: list[str] | None = None
    file_type: str | None = None
    total_pages: int | None = None
    total_documents: int | None = None


class StatusResponse(BaseModel):
    """
    当前会话知识库就绪状态响应。
    """

    status: str = "running"
    message: str
    pdf_loaded: bool = False
    documents_count: int = 0
    model: str | None = None


class ModelInfo(BaseModel):
    """可用模型信息。"""

    id: str
    name: str
    provider: str
    is_default: bool = False


class ModelsResponse(BaseModel):
    """模型目录列表响应。"""

    models: list[ModelInfo]
    default_model: str


class RuntimeProviderRow(BaseModel):
    """运行状态面板中的单个模型厂商状态行。"""

    id: str
    display_name: str
    llm_ready: bool
    embedding_ready: bool
    status: str


class RuntimeSummaryResponse(BaseModel):
    """公共运行状态摘要（`GET /runtime-summary`）。"""

    status: str
    providers: int
    working: int
    app_version: str
    default_model: str
    providers_detail: list[RuntimeProviderRow]
    pipeline_agents: int = 7
    embedding_chain_steps: int = 0
    llm_providers_ready: int = 0
    rate_limit_upload_per_minute: int = 0
    rate_limit_ask_per_minute: int = 0
    max_vector_sessions: int = 0
    faiss_session_max_age_days: int = 0
    total_pdf_uploads: int = 0
    total_chat_completions: int = 0


class ErrorResponse(BaseModel):
    """标准错误响应。"""

    detail: str
    error_code: str | None = None


class AgentStepInfo(BaseModel):
    """兼容旧版的 Agent 步骤信息模型。"""

    agent: str
    input_summary: str
    output_summary: str
    duration_ms: float


# ============================================================================
# 转人工工单、Webhook 与运营分析模型 (Handoff Tickets & Analytics Models)
# ============================================================================


class HandoffTicketCreate(BaseModel):
    """提交转人工工单请求体。"""

    customer_email: str = Field(..., min_length=3, max_length=200)
    question: str = Field(..., min_length=1, max_length=2000)
    ai_answer: str | None = None
    reason: str = "user_requested"
    customer_name: str | None = None
    source_channel: str = "web"


class HandoffTicketItem(BaseModel):
    """转人工工单记录。"""

    id: int
    ticket_code: str
    session_id: str
    customer_email: str
    customer_name: str | None = None
    question: str
    ai_answer: str | None = None
    reason: str = "user_requested"
    source_channel: str = "web"
    status: str = "open"
    webhook_delivered: bool = False
    webhook_channels: list[str] = Field(default_factory=list)
    created_at: str


class HandoffTicketStatusUpdate(BaseModel):
    """更新工单状态请求体。"""

    status: Literal["open", "resolved"]


class ChatLogItem(BaseModel):
    """会话日志明细。"""

    id: int
    session_id: str
    question: str
    answer_preview: str
    model_used: str | None = None
    retrieval_mode: str = "hybrid"
    retrieval_ms: float = 0.0
    total_ms: float = 0.0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    estimated_cost_usd: float = 0.0
    max_similarity: float | None = None
    resolved_by_ai: bool = True
    handoff_reason: str | None = None
    created_at: str


class AnalyticsSummaryResponse(BaseModel):
    """后台运营监控总览响应（解决率、成本、工单与近期日志）。"""

    total_conversations: int = 0
    ai_resolved_count: int = 0
    handoff_triggered_count: int = 0
    ai_resolution_rate: float = 0.0
    total_tickets: int = 0
    open_tickets: int = 0
    total_tokens: int = 0
    total_cost_usd: float = 0.0
    avg_retrieval_ms: float = 0.0
    recent_logs: list[ChatLogItem] = Field(default_factory=list)


class WebhookConfigModel(BaseModel):
    """页面端可读写保存的 8 大通知渠道配置。"""

    slack_webhook_url: str = ""
    discord_webhook_url: str = ""
    teams_webhook_url: str = ""
    custom_webhook_url: str = ""
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    whatsapp_phone_number_id: str = ""
    whatsapp_access_token: str = ""
    whatsapp_to_number: str = ""
    feishu_webhook_url: str = ""
    feishu_webhook_secret: str = ""
    wecom_webhook_url: str = ""


class WebhookTestRequest(BaseModel):
    """后台测试通知渠道连通性请求体（支持不落盘的 ephemeral_config 临时测试）。"""

    webhook_url: str | None = None
    channel: Literal[
        "auto", "slack", "discord", "teams", "telegram", "whatsapp", "custom", "feishu", "wecom"
    ] = "auto"
    ephemeral_config: WebhookConfigModel | None = None


class WebhookStatusResponse(BaseModel):
    """已配置的通知渠道状态。"""

    slack_configured: bool = False
    discord_configured: bool = False
    teams_configured: bool = False
    telegram_configured: bool = False
    whatsapp_configured: bool = False
    custom_configured: bool = False
    feishu_configured: bool = False
    wecom_configured: bool = False
    active_channels: list[str] = Field(default_factory=list)
