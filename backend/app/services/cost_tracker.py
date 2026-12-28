"""
Token 用量与估算费用统计服务（Cost Tracker）

职责：
1. 维护主流商用模型（OpenAI / Claude / DeepSeek / Gemini / OpenRouter 免费模型等）的
   输入/输出单价表（单位：USD / 1M tokens）。
2. 优先解析 LLM 响应返回的真实 `usage` / `usage_metadata`；若上游厂商流式模式未返回，
   则基于中英文混合文本规则进行高精度估算兜底，确保每次问答均有透明的成本指标。
"""

from __future__ import annotations

import math
import re
from typing import Any

# 主流模型价格表：(输入单价 USD / 1M tokens, 输出单价 USD / 1M tokens)
# 匹配策略：先精确匹配模型 ID，再按前缀/关键词模糊匹配；包含 ":free" 或 "/free" 一律计为 0。
MODEL_PRICING_PER_MILLION: dict[str, tuple[float, float]] = {
    # OpenAI
    "gpt-4o": (2.50, 10.00),
    "gpt-4o-mini": (0.15, 0.60),
    "gpt-4-turbo": (10.00, 30.00),
    # Anthropic Claude
    "claude-3-7-sonnet-20250219": (3.00, 15.00),
    "claude-3-5-sonnet": (3.00, 15.00),
    "anthropic/claude-3.5-sonnet": (3.00, 15.00),
    "claude-3-5-haiku-20241022": (0.80, 4.00),
    "anthropic/claude-3.5-haiku": (0.80, 4.00),
    # DeepSeek
    "deepseek-chat": (0.27, 1.10),
    "deepseek/deepseek-chat": (0.27, 1.10),
    "deepseek-reasoner": (0.55, 2.19),
    # Google Gemini
    "gemini-2.5-flash": (0.15, 0.60),
    "gemini-2.5-flash-lite": (0.075, 0.30),
    "gemini-2.0-flash": (0.10, 0.40),
    "gemini-flash-latest": (0.10, 0.40),
    # Groq / 开源托管低价模型
    "openai/gpt-oss-120b": (0.15, 0.60),
    "openai/gpt-oss-20b": (0.08, 0.30),
    "qwen/qwen3.6-27b": (0.12, 0.40),
}

# 默认回退价格（针对未列入价格表的付费模型）
DEFAULT_FALLBACK_PRICING: tuple[float, float] = (0.20, 0.60)

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3400-\u4dbf]")


def estimate_tokens(text: str) -> int:
    """
    中英文混合文本 Token 数量估算器。

    规则：
    - 中文汉字平均约 1.5 字符 / token（保守按 0.75 token / 字估算）
    - 英文及数字平均约 4 字符 / token
    """
    if not text:
        return 0
    cjk_count = len(_CJK_RE.findall(text))
    other_count = max(0, len(text) - cjk_count)
    estimated = cjk_count * 0.75 + other_count / 4.0
    return max(1, int(math.ceil(estimated)))


def resolve_model_pricing(model_id: str | None) -> tuple[float, float]:
    """
    根据模型 ID 查询 (输入单价, 输出单价)（单位：USD / 1M tokens）。
    """
    if not model_id:
        return (0.0, 0.0)

    normalized = model_id.strip().lower()
    if ":free" in normalized or normalized.endswith("/free"):
        return (0.0, 0.0)

    if normalized in MODEL_PRICING_PER_MILLION:
        return MODEL_PRICING_PER_MILLION[normalized]

    # 模糊关键词匹配，兼容不同网关前缀（如 openrouter/openai/gpt-4o-mini）
    for key, price in MODEL_PRICING_PER_MILLION.items():
        if key in normalized:
            return price

    if "claude" in normalized:
        return (3.00, 15.00)
    if "deepseek" in normalized:
        return (0.27, 1.10)
    if "gemini" in normalized:
        return (0.10, 0.40)
    if "gpt-4o-mini" in normalized:
        return (0.15, 0.60)
    if "gpt-4" in normalized:
        return (2.50, 10.00)

    return DEFAULT_FALLBACK_PRICING


def calculate_cost_usd(
    model_id: str | None,
    prompt_tokens: int,
    completion_tokens: int,
) -> float:
    """
    计算单次调用的估算费用（USD），保留 6 位小数。
    """
    input_price, output_price = resolve_model_pricing(model_id)
    cost = (prompt_tokens / 1_000_000.0) * input_price + (
        completion_tokens / 1_000_000.0
    ) * output_price
    return round(cost, 6)


def build_usage_metrics(
    model_id: str | None,
    prompt_text: str,
    completion_text: str,
    raw_usage: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    统一构建 Token 用量与费用字典。

    若上游 LLM 返回真实 token 统计则优先采用，否则自动回退为本地估算。
    """
    prompt_tokens = 0
    completion_tokens = 0
    is_estimated = True

    if raw_usage:
        p_tok = raw_usage.get("prompt_tokens") or raw_usage.get("input_tokens") or 0
        c_tok = raw_usage.get("completion_tokens") or raw_usage.get("output_tokens") or 0
        if int(p_tok) > 0 or int(c_tok) > 0:
            prompt_tokens = int(p_tok)
            completion_tokens = int(c_tok)
            is_estimated = False

    if is_estimated:
        prompt_tokens = estimate_tokens(prompt_text)
        completion_tokens = estimate_tokens(completion_text)

    total_tokens = prompt_tokens + completion_tokens
    estimated_cost_usd = calculate_cost_usd(model_id, prompt_tokens, completion_tokens)

    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": total_tokens,
        "estimated_cost_usd": estimated_cost_usd,
        "usage_estimated": is_estimated,
    }
