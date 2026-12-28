"""
转人工工单、Webhook 通知与运营监控统计路由（Support & Analytics Routes）

提供接口：
- `POST /tickets`：用户点击「Contact Human」或防幻觉兜底时创建转人工工单，并自动推送 Webhook
- `GET /tickets`：管理后台获取工单列表
- `PATCH /tickets/{ticket_id}`：管理后台更新工单状态（open / resolved）
- `GET /analytics/summary`：获取 AI 自动解决率、Token 消耗、估算费用与近期会话日志
- `GET /webhooks/status`：查询已配置的 Slack / 飞书 / 企微 Webhook 状态
- `POST /webhooks/test`：一键测试 Webhook 连通性
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException

from ..models import (
    AnalyticsSummaryResponse,
    HandoffTicketCreate,
    HandoffTicketItem,
    HandoffTicketStatusUpdate,
    WebhookConfigModel,
    WebhookStatusResponse,
    WebhookTestRequest,
)
from ..services.ip_rate_limit import (
    check_ticket_rate_limit,
    check_webhook_test_rate_limit,
)
from ..services.support_store import get_support_store
from ..services.turnstile import require_turnstile
from ..services.webhook_notifier import (
    dispatch_ticket_webhooks,
    get_configured_webhooks,
    mask_webhook_config,
    send_test_webhook,
    validate_webhook_url,
)

router = APIRouter(tags=["Support & Analytics"])


@router.post("/tickets", response_model=HandoffTicketItem)
async def create_handoff_ticket(
    payload: HandoffTicketCreate,
    _: None = Depends(check_ticket_rate_limit),
    __: None = Depends(require_turnstile),
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """
    创建转人工工单并同步推送到已配置的 Slack / 飞书 / 企业微信 Webhook。
    """
    session_id = (x_chat_session_id or "anonymous-widget").strip()
    store = get_support_store()

    # 先落库获取工单号，再推送 Webhook 并按需更新状态
    ticket = store.create_ticket(
        session_id=session_id,
        customer_email=payload.customer_email,
        customer_name=payload.customer_name,
        question=payload.question,
        ai_answer=payload.ai_answer,
        reason=payload.reason,
        source_channel=payload.source_channel,
        webhook_delivered=False,
        webhook_channels=[],
    )

    delivered, channels = dispatch_ticket_webhooks(
        ticket_code=ticket["ticket_code"],
        customer_email=ticket["customer_email"],
        customer_name=ticket["customer_name"],
        question=ticket["question"],
        reason=ticket["reason"],
        source_channel=ticket["source_channel"],
        session_id=session_id,
    )
    if delivered:
        # 更新投递标记（轻量直接更新内存响应并持久化）
        ticket["webhook_delivered"] = True
        ticket["webhook_channels"] = channels
        from contextlib import closing
        import json

        with store._lock, closing(store._connect()) as conn:  # noqa: SLF001
            conn.execute(
                "UPDATE handoff_tickets SET webhook_delivered = 1, webhook_channels = ? WHERE id = ?",
                (json.dumps(channels, ensure_ascii=False), ticket["id"]),
            )
            conn.commit()

    return HandoffTicketItem(**ticket)


@router.get("/tickets", response_model=list[HandoffTicketItem])
async def list_handoff_tickets(
    limit: int = 50,
    scope: str = "session",
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """获取转人工工单列表（默认按当前 X-Chat-Session-Id 隔离，scope=all 查看全局）。"""
    store = get_support_store()
    sid = (x_chat_session_id or "").strip() if scope != "all" else None
    rows = store.list_tickets(limit=max(1, min(limit, 200)), session_id=sid or None)
    return [HandoffTicketItem(**r) for r in rows]


@router.patch("/tickets/{ticket_id}", response_model=HandoffTicketItem)
async def update_handoff_ticket_status(
    ticket_id: int,
    payload: HandoffTicketStatusUpdate,
):
    """标记工单为已解决或重新打开。"""
    store = get_support_store()
    updated = store.update_ticket_status(ticket_id, payload.status)
    if not updated:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return HandoffTicketItem(**updated)


@router.get("/analytics/summary", response_model=AnalyticsSummaryResponse)
async def get_analytics_summary(
    log_limit: int = 30,
    scope: str = "session",
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """获取商业运营总览（默认按当前会话隔离，scope=all 查看全局汇总）。"""
    store = get_support_store()
    sid = (x_chat_session_id or "").strip() if scope != "all" else None
    summary = store.get_analytics_summary(
        log_limit=max(1, min(log_limit, 100)),
        session_id=sid or None,
    )
    return AnalyticsSummaryResponse(**summary)


@router.get("/webhooks/status", response_model=WebhookStatusResponse)
async def get_webhook_status(
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """查询当前会话生效的 Webhook 通知渠道状态。"""
    sid = (x_chat_session_id or "").strip() or None
    targets, _ = get_configured_webhooks(session_id=sid)
    configured = {ch for ch, _, _ in targets}
    return WebhookStatusResponse(
        slack_configured="slack" in configured,
        discord_configured="discord" in configured,
        teams_configured="teams" in configured,
        telegram_configured="telegram" in configured,
        whatsapp_configured="whatsapp" in configured,
        custom_configured="custom" in configured,
        feishu_configured="feishu" in configured,
        wecom_configured="wecom" in configured,
        active_channels=sorted(configured),
    )


@router.get("/webhooks/config", response_model=WebhookConfigModel)
async def get_webhook_config(
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """仅脱敏回显当前会话自己保存的 Webhook 配置（绝不明文返回任何密钥/Token）。"""
    sid = (x_chat_session_id or "").strip()
    cfg = get_support_store().get_session_webhook_config(sid)
    return WebhookConfigModel(**mask_webhook_config(cfg))


@router.put("/webhooks/config", response_model=WebhookConfigModel)
async def update_webhook_config(
    payload: WebhookConfigModel,
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """
    按当前会话隔离保存 Webhook 配置：
    1. 强制官方 HTTPS 域名白名单校验（防 SSRF 攻击）；
    2. 未修改的脱敏字段（含 ••••）自动保留原值；
    3. 返回脱敏后的配置。
    """
    sid = (x_chat_session_id or "").strip()
    if not sid:
        raise HTTPException(status_code=400, detail="Missing X-Chat-Session-Id header")

    incoming = payload.model_dump()
    # 过滤掉未改动、仍为脱敏掩码的字段，保留原保存值
    filtered_updates: dict[str, str | None] = {
        k: v for k, v in incoming.items() if "••••" not in (v or "")
    }

    # 域名白名单校验（防 SSRF）
    for ch, field_name in (
        ("slack", "slack_webhook_url"),
        ("feishu", "feishu_webhook_url"),
        ("wecom", "wecom_webhook_url"),
    ):
        if field_name in filtered_updates:
            ok_url, err_msg = validate_webhook_url(ch, filtered_updates[field_name] or "")
            if not ok_url:
                raise HTTPException(status_code=400, detail=err_msg)

    saved = get_support_store().save_session_webhook_config(sid, filtered_updates)
    return WebhookConfigModel(**mask_webhook_config(saved))


@router.delete("/webhooks/config")
async def clear_webhook_config(
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """一键清空当前会话保存的 Webhook 配置。"""
    sid = (x_chat_session_id or "").strip()
    if sid:
        get_support_store().clear_session_webhook_config(sid)
    return {"message": "Session webhook configuration cleared"}


@router.post("/webhooks/test")
async def test_webhook(
    payload: WebhookTestRequest,
    _: None = Depends(check_webhook_test_rate_limit),
    x_chat_session_id: Annotated[str | None, Header()] = None,
):
    """测试当前会话配置的 Webhook 连通性（支持不落盘 ephemeral_config 临时测试）。"""
    sid = (x_chat_session_id or "").strip() or None
    ephemeral_dict = (
        payload.ephemeral_config.model_dump() if payload.ephemeral_config else None
    )
    return send_test_webhook(
        webhook_url=payload.webhook_url,
        channel=payload.channel,
        session_id=sid,
        ephemeral_config=ephemeral_dict,
    )
