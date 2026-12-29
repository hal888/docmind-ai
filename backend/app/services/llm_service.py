"""
LLM Service

Manages language model interactions with multi-provider support.
Implements ordered failover logic across OpenRouter, Groq, Gemini,
Hugging Face, and direct OpenAI for maximum reliability.

``generate_answer`` builds a small LCEL chain (prompt | llm | parser) each call;
``get_available_models`` aggregates static model lists from providers that have keys.
"""

import logging
import time
from collections.abc import AsyncGenerator
from typing import Any, cast

from langchain_core.documents import Document
from langchain_core.output_parsers import StrOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_core.runnables import RunnablePassthrough
from langchain_openai import ChatOpenAI

from ..config import (
    AI_PROVIDERS,
    PROVIDER_PRIORITY,
    AIProvider,
    get_default_provider,
    get_settings,
    provider_has_credentials,
)
from .cost_tracker import build_usage_metrics

logger = logging.getLogger(__name__)


class LLMService:
    """
    Service for LLM-based text generation.

    Features:
    - Multi-provider support (OpenRouter, Groq, OpenAI, Gemini, HuggingFace)
    - Automatic ordered failover on provider failure
    - RAG chain construction

    Usage:
        service = LLMService()
        answer, model, time_s = service.generate_answer(question, docs)
    """

    # 纯英文 Prompt（严禁出现任何汉字，防止 DeepSeek 等中文强偏好模型在英文提问时误输出中文）
    RAG_PROMPT_TEMPLATE_EN = """You are a careful, document-grounded customer support assistant.
You MUST reply strictly in English.
Use ONLY the provided context and never fabricate facts beyond what the context supports.
IMPORTANT policy reasoning rule: If the context states a general or broader policy that directly applies to the user's specific case (for example, "international shipping takes 6-10 business days" when asked about a specific country), answer directly using that general policy and briefly note that no separate region-specific exception is listed — do NOT open with a "cannot find" refusal in that case.
ONLY if the context contains NO relevant policy or information at all, reply: "I cannot find this information in the document."
When listing items, include only explicitly stated items and preserve document terminology.

Context:
{context}

Question: {question}

Answer (in English): """

    # 纯中文 Prompt（中文提问时使用，确保回答自然准确）
    RAG_PROMPT_TEMPLATE_ZH = """你是一位严谨、完全基于知识库原文作答的智能客服助手。
请严格使用简体中文清晰自然地回答，严禁编造文档未提及的事实或承诺。
重要政策推理规则：如果文档中的通用/上位政策可直接适用于用户询问的具体情况（例如文档写了“国际及跨境物流通常 6-10 个工作日”，用户问某具体国家的国际物流），请直接依据该通用政策作答并简要说明文档未单独列明该地区例外，切勿在开头输出“文档中未找到相关信息”。
仅当上下文完全不包含任何相关政策或信息时，才回复：“抱歉，文档中未找到相关信息，建议转人工客服核实。”

参考原文：
{context}

用户问题：{question}

回答（请用中文）："""

    # 保留旧属性名兼容外部引用
    RAG_PROMPT_TEMPLATE = RAG_PROMPT_TEMPLATE_EN

    @classmethod
    def _select_prompt_template(cls, question: str) -> str:
        """按提问语种选择完全纯净的中文或英文 Prompt，彻底避免跨语言跑偏。"""
        has_cjk = any("\u4e00" <= ch <= "\u9fff" for ch in (question or ""))
        return cls.RAG_PROMPT_TEMPLATE_ZH if has_cjk else cls.RAG_PROMPT_TEMPLATE_EN

    def __init__(self, model: str | None = None):
        self.settings = get_settings()
        self.model = model or self.settings.default_model
        # 保存最近一次调用的 Token 与成本指标，供 Synthesizer/Pipeline 读取
        self.last_usage_metrics: dict[str, Any] = {}

    # ------------------------------------------------------------------
    # Provider / LLM helpers
    # ------------------------------------------------------------------

    def _resolve_llm_api_key(self, provider: AIProvider) -> Any:
        s = self.settings
        if provider.name == "openrouter":
            return provider.api_key or s.openrouter_api_key
        if provider.name == "openai":
            return provider.api_key or s.openai_direct_api_key
        if provider.name == "groq":
            return provider.api_key or s.groq_api_key
        if provider.name == "gemini":
            return provider.api_key or s.google_api_key
        if provider.name == "huggingface":
            return provider.api_key or s.hf_api_key
        if provider.name == "deepseek":
            return provider.api_key or s.deepseek_api_key
        if provider.name == "claude":
            return provider.api_key or s.anthropic_api_key
        return provider.api_key

    def _build_llm(self, provider: AIProvider, model_id: str) -> ChatOpenAI:
        """Create a ChatOpenAI instance pointing at the given provider."""
        base_url = (
            self.settings.openrouter_api_base
            if provider.name == "openrouter"
            else provider.base_url
        )
        return ChatOpenAI(
            base_url=base_url,
            api_key=cast(Any, self._resolve_llm_api_key(provider)),
            model=model_id,
            temperature=self.settings.temperature,
            max_tokens=self.settings.max_tokens,  # pyright: ignore[reportCallIssue]
            timeout=15.0,
            max_retries=0,
        )

    def _find_provider_for_model(self, model: str) -> AIProvider | None:
        """Find which provider supports the given model."""
        for provider in AI_PROVIDERS.values():
            if model in provider.models and provider_has_credentials(provider):
                return provider
        return None

    def _get_llm(self, model: str | None = None) -> tuple[ChatOpenAI, str]:
        """Get LLM instance for the requested model."""
        target_model = model or self.model
        provider = self._find_provider_for_model(target_model)
        if not provider:
            provider = get_default_provider()
        return self._build_llm(provider, target_model), target_model

    # ------------------------------------------------------------------
    # Failover-aware generation
    # ------------------------------------------------------------------

    def _llm_attempt_sequence(self, preferred_model: str | None) -> list[tuple[AIProvider, str]]:
        """Ordered (provider, model_id) tries: selected provider first, then all credentialed models."""
        seen: set[tuple[str, str]] = set()
        seq: list[tuple[AIProvider, str]] = []

        def add(p: AIProvider, mid: str) -> None:
            if not provider_has_credentials(p) or mid not in p.models:
                return
            key = (p.name, mid)
            if key in seen:
                return
            seen.add(key)
            seq.append((p, mid))

        if preferred_model:
            # User selection gets first priority to preserve explicit intent.
            pref_p = self._find_provider_for_model(preferred_model)
            if pref_p and preferred_model in pref_p.models:
                add(pref_p, preferred_model)
                for mid in pref_p.models:
                    if mid != preferred_model:
                        add(pref_p, mid)

        # Then append the global reliability order from config as fallback chain.
        for name in PROVIDER_PRIORITY:
            p = AI_PROVIDERS.get(name)
            if not p:
                continue
            for mid in p.models:
                add(p, mid)

        return seq

    def _generate_with_failover(
        self,
        question: str,
        context: str,
        preferred_model: str | None = None,
    ) -> tuple[str, str]:
        """
        Try the preferred model first, then every other credentialed model in priority order.
        Returns (answer, model_used).
        """
        template = self._select_prompt_template(question)
        prompt = ChatPromptTemplate.from_template(template)
        payload = {"context": context, "question": question}
        rendered_prompt = template.format(context=context, question=question)

        for provider, model_id in self._llm_attempt_sequence(preferred_model):
            try:
                # 直接调用 ChatOpenAI 以提取上游返回的真实 usage_metadata（无则返回后由本地估算兜底）
                llm = self._build_llm(provider, model_id)
                messages = prompt.format_messages(**payload)
                ai_msg = llm.invoke(messages)
                answer = (
                    ai_msg.content
                    if isinstance(ai_msg.content, str)
                    else str(ai_msg.content)
                )
                raw_usage = getattr(ai_msg, "usage_metadata", None) or (
                    (getattr(ai_msg, "response_metadata", None) or {}).get("token_usage")
                )
                self.last_usage_metrics = build_usage_metrics(
                    model_id=model_id,
                    prompt_text=rendered_prompt,
                    completion_text=answer,
                    raw_usage=raw_usage if isinstance(raw_usage, dict) else None,
                )
                logger.info("LLM succeeded: %s / %s", provider.name, model_id)
                return answer, model_id
            except Exception as exc:
                logger.warning("LLM %s/%s failed: %s", provider.name, model_id, exc)

        raise RuntimeError("All AI providers failed. Check your API keys and try again.")

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    @staticmethod
    def _format_docs(docs: list[Document]) -> str:
        """Format retrieved documents into context string."""
        return "\n\n---\n\n".join(
            f"[Source: Page {doc.metadata.get('page', 'N/A')}]\n{doc.page_content}"
            for doc in docs
        )

    def generate_answer(
        self,
        question: str,
        context_docs: list[Document],
        model: str | None = None,
    ) -> tuple[str, str, float]:
        """
        Generate an answer using RAG with automatic failover.

        Returns:
            Tuple of (answer, model_used, processing_time_seconds)
        """
        start_time = time.time()
        # Retrieved chunks become one context payload for prompt grounding.
        context = self._format_docs(context_docs)
        answer, model_used = self._generate_with_failover(question, context, model or self.model)
        processing_time = time.time() - start_time
        return answer, model_used, processing_time

    async def stream_answer_with_failover(
        self,
        question: str,
        context_docs: list[Document],
        model: str | None = None,
    ) -> AsyncGenerator[dict[str, Any], None]:
        """
        Stream answer tokens from providers in failover order.

        Yields dict events:
            {"type": "token", "content": "...", "model_used": "..."}
            {"type": "complete", "model_used": "..."}
        """
        context = self._format_docs(context_docs)
        template = self._select_prompt_template(question)
        prompt = ChatPromptTemplate.from_template(template)
        payload = {"context": context, "question": question}
        rendered_prompt = template.format(context=context, question=question)

        for provider, model_id in self._llm_attempt_sequence(model or self.model):
            try:
                llm = self._build_llm(provider, model_id)
                chain = prompt | llm | StrOutputParser()
                collected: list[str] = []
                async for chunk in chain.astream(payload):
                    text = chunk if isinstance(chunk, str) else str(chunk)
                    if text:
                        collected.append(text)
                        yield {
                            "type": "token",
                            "content": text,
                            "model_used": model_id,
                        }
                full_answer = "".join(collected)
                usage = build_usage_metrics(
                    model_id=model_id,
                    prompt_text=rendered_prompt,
                    completion_text=full_answer,
                    raw_usage=None,
                )
                self.last_usage_metrics = usage
                logger.info("LLM stream succeeded: %s / %s", provider.name, model_id)
                yield {
                    "type": "complete",
                    "model_used": model_id,
                    "usage": usage,
                }
                return
            except Exception as exc:
                logger.warning(
                    "LLM stream %s/%s failed: %s", provider.name, model_id, exc
                )

        raise RuntimeError("All AI providers failed. Check your API keys and try again.")

    def create_rag_chain(self, retriever, model: str | None = None):
        """Create a complete RAG chain with retriever."""
        llm, _ = self._get_llm(model)
        prompt = ChatPromptTemplate.from_template(self.RAG_PROMPT_TEMPLATE)
        chain = (
            {
                "context": retriever | self._format_docs,
                "question": RunnablePassthrough(),
            }
            | prompt
            | llm
            | StrOutputParser()
        )
        return chain

    @staticmethod
    def get_available_models() -> list[dict]:
        """Get list of all available models across enabled providers."""
        settings = get_settings()
        models = []
        for provider in AI_PROVIDERS.values():
            if provider_has_credentials(provider):
                for model_id in provider.models:
                    models.append({
                        "id": model_id,
                        "name": model_id.split("/")[-1].replace("-", " ").title(),
                        "provider": provider.name,
                        "is_default": model_id == settings.default_model,
                    })
        return models
