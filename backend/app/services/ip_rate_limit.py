"""
线上防刷限流与每日预算熔断服务（IP Rate Limit & Daily Budget Guardrail）

多层防护体系：
1. 每分钟滑动窗口 IP 限流（防突发并发洪水）：`/upload`、`/ask`、`/ask/stream`
2. 每小时滑动窗口 IP 限流（防刷工单与轰炸群通知）：`/tickets`、`/webhooks/test`、`/documents/reindex`
3. SQLite 持久化单 IP 每日配额（服务重启不重置，防慢速白嫖）
4. 全站每日硬预算熔断（`DAILY_BUDGET_USD` + `DAILY_MAX_ASK_GLOBAL`，防分布式肉鸡刷爆账单）
"""

from __future__ import annotations

import threading
import time
from collections import deque

from fastapi import HTTPException, Request

from ..config import get_settings
from .support_store import get_support_store

_lock = threading.Lock()
_upload_hits: dict[str, deque[float]] = {}
_ask_hits: dict[str, deque[float]] = {}
_ticket_hits: dict[str, deque[float]] = {}
_webhook_test_hits: dict[str, deque[float]] = {}
_reindex_hits: dict[str, deque[float]] = {}


def client_ip(request: Request) -> str:
    """提取真实客户端 IP（优先读取反代头 X-Real-IP / X-Forwarded-For）。"""
    x_real = request.headers.get("x-real-ip")
    if x_real:
        part = x_real.strip().split(",")[0].strip()
        if part:
            return part
    xff = request.headers.get("x-forwarded-for")
    if xff:
        part = xff.split(",")[0].strip()
        if part:
            return part
    if request.client:
        return request.client.host
    return "unknown"


def _prune_and_allow(
    store: dict[str, deque[float]],
    key: str,
    max_events: int,
    window_seconds: float,
) -> bool:
    now = time.monotonic()
    cutoff = now - window_seconds
    with _lock:
        q = store.get(key)
        if q is None:
            q = deque()
            store[key] = q
        while q and q[0] < cutoff:
            q.popleft()
        if len(q) >= max_events:
            return False
        q.append(now)
        return True


def check_upload_rate_limit(request: Request) -> None:
    """校验文档上传的每分钟频控与单 IP 每日上传配额。"""
    settings = get_settings()
    ip = client_ip(request)

    per_min = int(settings.rate_limit_upload_per_minute)
    if per_min > 0 and not _prune_and_allow(_upload_hits, ip, per_min, 60.0):
        raise HTTPException(
            status_code=429,
            detail="上传过于频繁，请 1 分钟后再试 / Too many uploads. Try again in a minute.",
            headers={"Retry-After": "60"},
        )

    daily_limit = int(settings.daily_upload_limit_per_ip)
    if daily_limit > 0:
        allowed, _ = get_support_store().check_and_increment_ip_daily_quota(
            ip, "upload", daily_limit
        )
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail=f"今日文档上传次数已达上限（{daily_limit} 次/天），请明日再试 / Daily upload quota reached.",
            )


def check_ask_rate_limit(request: Request) -> None:
    """校验问答的每分钟频控、全站每日预算硬熔断与单 IP 每日问答配额。"""
    settings = get_settings()
    ip = client_ip(request)

    # 1. 每分钟突发限流
    per_min = int(settings.rate_limit_ask_per_minute)
    if per_min > 0 and not _prune_and_allow(_ask_hits, ip, per_min, 60.0):
        raise HTTPException(
            status_code=429,
            detail="提问过于频繁，请稍后再试 / Too many questions. Try again in a minute.",
            headers={"Retry-After": "60"},
        )

    store = get_support_store()

    # 2. 全站每日硬预算与总次数熔断（防分布式刷爆账单）
    if settings.daily_budget_usd > 0 or settings.daily_max_ask_global > 0:
        today_usage = store.get_today_global_usage()
        if (
            settings.daily_budget_usd > 0
            and today_usage["total_cost_usd"] >= settings.daily_budget_usd
        ):
            raise HTTPException(
                status_code=429,
                detail="今日公开体验总预算已达上限，系统已开启成本保护 / Daily demo budget reached. Please try again tomorrow.",
            )
        if (
            settings.daily_max_ask_global > 0
            and today_usage["ask_count"] >= settings.daily_max_ask_global
        ):
            raise HTTPException(
                status_code=429,
                detail="今日全站体验次数已达上限，请明日再试 / Daily global demo limit reached.",
            )

    # 3. 单 IP 每日问答配额
    daily_ip_limit = int(settings.daily_ask_limit_per_ip)
    if daily_ip_limit > 0:
        allowed, _ = store.check_and_increment_ip_daily_quota(
            ip, "ask", daily_ip_limit
        )
        if not allowed:
            raise HTTPException(
                status_code=429,
                detail=f"您今日的免费体验提问额度已用完（{daily_ip_limit} 次/天），请明日再试 / Daily question quota reached.",
            )


def check_ticket_rate_limit(request: Request) -> None:
    """限制单 IP 每小时提交转人工工单次数，防止恶意刷工单。"""
    limit = int(get_settings().rate_limit_ticket_per_hour)
    if limit <= 0:
        return
    if not _prune_and_allow(_ticket_hits, client_ip(request), limit, 3600.0):
        raise HTTPException(
            status_code=429,
            detail="工单提交过于频繁，请稍后再试 / Too many tickets submitted. Please try later.",
            headers={"Retry-After": "3600"},
        )


def check_webhook_test_rate_limit(request: Request) -> None:
    """限制单 IP 每小时测试 Webhook 次数，防止轰炸通知群。"""
    limit = int(get_settings().rate_limit_webhook_test_per_hour)
    if limit <= 0:
        return
    if not _prune_and_allow(_webhook_test_hits, client_ip(request), limit, 3600.0):
        raise HTTPException(
            status_code=429,
            detail="Webhook 测试过于频繁，请稍后再试 / Too many webhook tests. Please try later.",
            headers={"Retry-After": "3600"},
        )


def check_reindex_rate_limit(request: Request) -> None:
    """限制单 IP 每小时重建索引次数，防止 CPU/Embedding 滥用。"""
    limit = int(get_settings().rate_limit_reindex_per_hour)
    if limit <= 0:
        return
    if not _prune_and_allow(_reindex_hits, client_ip(request), limit, 3600.0):
        raise HTTPException(
            status_code=429,
            detail="索引重建过于频繁，请稍后再试 / Too many reindex requests. Please try later.",
            headers={"Retry-After": "3600"},
        )
