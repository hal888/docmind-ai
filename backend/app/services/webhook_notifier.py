"""
转人工工单 Webhook 推送服务（Slack / 飞书 / 企业微信）

职责：
1. 自动识别目标 Webhook URL 所属平台（Slack / Feishu / WeCom），构造平台原生卡片/Markdown 载荷。
2. 使用标准库 `urllib.request` 发送 HTTP POST（超时 6 秒，失败仅记录日志不阻塞工单入库）。
3. 支持从 `.env` 读取全局渠道配置，也支持后台管理页传入临时 URL 进行连通性测试。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import logging
import time
import urllib.parse
import urllib.request
from typing import Any

from ..config import get_settings
from .support_store import get_support_store

logger = logging.getLogger(__name__)

# 各渠道官方 HTTPS 域名白名单（防止 SSRF 探测内网 IP 或非法第三方地址）
ALLOWED_WEBHOOK_HOSTS: dict[str, tuple[str, ...]] = {
    "feishu": ("open.feishu.cn", "open.larksuite.com"),
    "wecom": ("qyapi.weixin.qq.com",),
    "slack": ("hooks.slack.com",),
    "discord": ("discord.com", "discordapp.com"),
    "teams": ("webhook.office.com", "logic.azure.com"),
    "telegram": ("api.telegram.org",),
    "whatsapp": ("graph.facebook.com",),
}


def validate_webhook_url(channel: str, url: str) -> tuple[bool, str]:
    """
    校验用户提交的 Webhook URL 是否为合法的官方 HTTPS 域名（防 SSRF 攻击）。
    空字符串视为未配置，直接放行。
    """
    cleaned = (url or "").strip()
    if not cleaned:
        return True, ""

    parsed = urllib.parse.urlparse(cleaned)
    if parsed.scheme.lower() != "https":
        return False, f"{channel}: 仅允许 HTTPS 协议地址"

    host = (parsed.hostname or "").lower()
    if not host:
        return False, f"{channel}: 无效的 URL 域名"

    allowed = ALLOWED_WEBHOOK_HOSTS.get(channel)
    if allowed:
        if not any(host == h or host.endswith(f".{h}") for h in allowed):
            return False, f"{channel}: 仅允许官方域名 ({', '.join(allowed)})"

    return True, ""


def mask_secret_value(value: str) -> str:
    """
    对敏感 URL / Token / 签名密钥执行脱敏处理（只写不明文回显）。
    """
    cleaned = (value or "").strip()
    if not cleaned:
        return ""
    if "••••" in cleaned:
        return cleaned
    if cleaned.startswith("https://"):
        parsed = urllib.parse.urlparse(cleaned)
        tail = cleaned[-4:] if len(cleaned) > 12 else ""
        return f"https://{parsed.netloc}/••••••{tail}"
    if len(cleaned) <= 8:
        return "••••••"
    return f"{cleaned[:4]}••••••{cleaned[-4:]}"


def mask_webhook_config(cfg: dict[str, str]) -> dict[str, str]:
    """将完整配置字典中的所有敏感字段脱敏后返回给前端展示。"""
    masked: dict[str, str] = {}
    for k, v in cfg.items():
        # chat_id / phone_number_id / to_number 属于标识，也做适度脱敏或保留末尾
        masked[k] = mask_secret_value(v)
    return masked


def _gen_feishu_sign(secret: str, timestamp: int) -> str:
    """按飞书自定义机器人官方规范生成 HMAC-SHA256 签名。"""
    string_to_sign = f"{timestamp}\n{secret}"
    hmac_code = hmac.new(
        string_to_sign.encode("utf-8"), digestmod=hashlib.sha256
    ).digest()
    return base64.b64encode(hmac_code).decode("utf-8")


def detect_webhook_channel(url: str, preferred: str = "auto") -> str:
    """根据 URL 域名自动判断通知平台类型（支持 Slack/Discord/Teams/Telegram/WhatsApp/飞书/企微/Custom）。"""
    if preferred in {"slack", "discord", "teams", "telegram", "whatsapp", "custom", "feishu", "wecom"}:
        return preferred
    lower = (url or "").lower()
    if "hooks.slack.com" in lower:
        return "slack"
    if "discord.com/api/webhooks" in lower or "discordapp.com/api/webhooks" in lower:
        return "discord"
    if "webhook.office.com" in lower or "logic.azure.com" in lower:
        return "teams"
    if "api.telegram.org" in lower:
        return "telegram"
    if "graph.facebook.com" in lower:
        return "whatsapp"
    if "open.feishu.cn" in lower or "open.larksuite.com" in lower:
        return "feishu"
    if "qyapi.weixin.qq.com" in lower:
        return "wecom"
    return "custom"


def build_webhook_payload(
    channel: str,
    *,
    ticket_code: str,
    customer_email: str,
    question: str,
    reason: str,
    source_channel: str = "web",
    customer_name: str | None = None,
    feishu_secret: str | None = None,
    telegram_chat_id: str | None = None,
    whatsapp_to_number: str | None = None,
) -> dict[str, Any]:
    """按不同 IM 平台规范生成可读性高的工单通知消息体。"""
    who = f"{customer_name} <{customer_email}>" if customer_name else customer_email
    summary_lines = [
        f"Ticket: {ticket_code}",
        f"Customer: {who}",
        f"Channel: {source_channel} | Trigger: {reason}",
        f"Question: {question}",
    ]
    plain_text = "\n".join(summary_lines)

    if channel == "discord":
        # Discord Webhook 原生 Embed 富文本卡片
        return {
            "username": "DocMind AI Support",
            "embeds": [
                {
                    "title": f"🔔 Human Handoff Ticket: {ticket_code}",
                    "description": question,
                    "color": 0x2563EB,
                    "fields": [
                        {"name": "Customer", "value": who, "inline": True},
                        {
                            "name": "Channel / Trigger",
                            "value": f"{source_channel} / {reason}",
                            "inline": True,
                        },
                    ],
                    "footer": {"text": "DocMind AI · Human Handoff Alert"},
                }
            ],
        }

    if channel == "teams":
        # Microsoft Teams Incoming Webhook MessageCard 格式
        return {
            "@type": "MessageCard",
            "@context": "http://schema.org/extensions",
            "themeColor": "2563EB",
            "summary": f"New Human Handoff Ticket {ticket_code}",
            "sections": [
                {
                    "activityTitle": f"🔔 Human Handoff Ticket: {ticket_code}",
                    "activitySubtitle": f"DocMind AI · {source_channel} ({reason})",
                    "facts": [
                        {"name": "Customer", "value": who},
                        {"name": "Question", "value": question},
                    ],
                    "markdown": True,
                }
            ],
        }

    if channel == "telegram":
        # Telegram Bot API sendMessage（HTML 模式，安全转义特殊字符）
        safe_code = html.escape(ticket_code)
        safe_who = html.escape(who)
        safe_channel = html.escape(f"{source_channel} / {reason}")
        safe_q = html.escape(question)
        return {
            "chat_id": (telegram_chat_id or "").strip(),
            "parse_mode": "HTML",
            "text": (
                f"🔔 <b>DocMind AI Human Handoff Ticket: {safe_code}</b>\n"
                f"<b>Customer:</b> {safe_who}\n"
                f"<b>Channel / Trigger:</b> {safe_channel}\n"
                f"<b>Question:</b>\n{safe_q}"
            ),
        }

    if channel == "whatsapp":
        # Meta WhatsApp Business Cloud API 文本消息格式
        return {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": (whatsapp_to_number or "").strip(),
            "type": "text",
            "text": {
                "preview_url": False,
                "body": (
                    f"🔔 DocMind AI Human Handoff Ticket: {ticket_code}\n"
                    f"Customer: {who}\n"
                    f"Channel: {source_channel} ({reason})\n"
                    f"Question: {question}"
                ),
            },
        }

    if channel == "custom":
        # 标准结构化 JSON（无缝对接 Zapier / Make.com / n8n / HubSpot / Zendesk）
        return {
            "event": "ticket.created",
            "ticket_code": ticket_code,
            "customer_email": customer_email,
            "customer_name": customer_name or "",
            "question": question,
            "reason": reason,
            "source_channel": source_channel,
            "timestamp": int(time.time()),
            "text": f"[DocMind AI] {plain_text}",
        }

    if channel == "feishu":
        # 飞书自定义机器人富文本卡片格式（若配置了签名密钥则自动附加 timestamp + sign）
        payload: dict[str, Any] = {
            "msg_type": "post",
            "content": {
                "post": {
                    "zh_cn": {
                        "title": f"[DocMind AI 转人工工单] {ticket_code}",
                        "content": [
                            [{"tag": "text", "text": f"客户邮箱：{who}"}],
                            [{"tag": "text", "text": f"来源渠道：{source_channel}（触发原因：{reason}）"}],
                            [{"tag": "text", "text": f"客户问题：{question}"}],
                        ],
                    }
                }
            },
        }
        secret = (feishu_secret or "").strip()
        if secret:
            ts = int(time.time())
            payload["timestamp"] = str(ts)
            payload["sign"] = _gen_feishu_sign(secret, ts)
        return payload

    if channel == "wecom":
        # 企业微信群机器人 Markdown 格式
        md = (
            f"### 🔔 DocMind AI 转人工工单 `{ticket_code}`\n"
            f"> **客户**：{who}\n"
            f"> **渠道**：{source_channel} | **原因**：{reason}\n"
            f"> **问题**：{question}"
        )
        return {
            "msgtype": "markdown",
            "markdown": {"content": md},
        }

    # 默认 Slack Block Kit / 通用 text 兼容格式
    return {
        "text": f"🔔 New Human Handoff Ticket {ticket_code}\n{plain_text}",
        "blocks": [
            {
                "type": "header",
                "text": {
                    "type": "plain_text",
                    "text": f"🔔 Human Handoff Ticket: {ticket_code}",
                },
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Customer:*\n{who}"},
                    {"type": "mrkdwn", "text": f"*Channel / Trigger:*\n{source_channel} / {reason}"},
                ],
            },
            {
                "type": "section",
                "text": {"type": "mrkdwn", "text": f"*Customer Question:*\n>{question}"},
            },
        ],
    }


def _post_json(
    url: str,
    payload: dict[str, Any],
    timeout: float = 6.0,
    extra_headers: dict[str, str] | None = None,
) -> tuple[bool, str]:
    """
    向目标 Webhook / Bot API URL 发送 JSON POST 请求，并解析平台业务状态码。
    """
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    headers = {"Content-Type": "application/json; charset=utf-8"}
    if extra_headers:
        headers.update(extra_headers)

    req = urllib.request.Request(
        url,
        data=body,
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            resp_text = resp.read().decode("utf-8", errors="ignore").strip()
            if not (200 <= status < 300):
                return False, f"HTTP {status}: {resp_text[:200]}"

            if resp_text.startswith("{"):
                try:
                    data = json.loads(resp_text)
                    if isinstance(data, dict):
                        if "ok" in data and data["ok"] is False:
                            return False, f"Telegram error: {data.get('description', resp_text)}"
                        if isinstance(data.get("error"), dict):
                            err_obj = data["error"]
                            return False, f"WhatsApp error: {err_obj.get('message', resp_text)}"
                        if "code" in data and int(data["code"]) != 0:
                            return False, f"Feishu error code={data['code']}: {data.get('msg', resp_text)}"
                        if "StatusCode" in data and int(data["StatusCode"]) != 0:
                            return False, f"Feishu error StatusCode={data['StatusCode']}: {data.get('StatusMessage', resp_text)}"
                        if "errcode" in data and int(data["errcode"]) != 0:
                            return False, f"WeCom error errcode={data['errcode']}: {data.get('errmsg', resp_text)}"
                except ValueError:
                    pass

            return True, f"HTTP {status} ({resp_text[:120] or 'ok'})"
    except Exception as exc:
        logger.warning("Webhook delivery to %s failed: %s", url, exc)
        return False, str(exc)


def _build_targets_from_config(
    cfg: dict[str, str],
) -> list[tuple[str, str, dict[str, str]]]:
    """根据配置字典构造所有生效的 (channel, url, extra_headers) 发送目标。"""
    targets: list[tuple[str, str, dict[str, str]]] = []
    if cfg.get("slack_webhook_url"):
        targets.append(("slack", cfg["slack_webhook_url"], {}))
    if cfg.get("discord_webhook_url"):
        targets.append(("discord", cfg["discord_webhook_url"], {}))
    if cfg.get("teams_webhook_url"):
        targets.append(("teams", cfg["teams_webhook_url"], {}))
    if cfg.get("telegram_bot_token") and cfg.get("telegram_chat_id"):
        tg_url = f"https://api.telegram.org/bot{cfg['telegram_bot_token']}/sendMessage"
        targets.append(("telegram", tg_url, {}))
    if (
        cfg.get("whatsapp_phone_number_id")
        and cfg.get("whatsapp_access_token")
        and cfg.get("whatsapp_to_number")
    ):
        wa_url = f"https://graph.facebook.com/v20.0/{cfg['whatsapp_phone_number_id']}/messages"
        targets.append(
            ("whatsapp", wa_url, {"Authorization": f"Bearer {cfg['whatsapp_access_token']}"})
        )
    if cfg.get("custom_webhook_url"):
        targets.append(("custom", cfg["custom_webhook_url"], {}))
    if cfg.get("feishu_webhook_url"):
        targets.append(("feishu", cfg["feishu_webhook_url"], {}))
    if cfg.get("wecom_webhook_url"):
        targets.append(("wecom", cfg["wecom_webhook_url"], {}))
    return targets


def get_configured_webhooks(
    session_id: str | None = None,
) -> tuple[list[tuple[str, str, dict[str, str]]], dict[str, str]]:
    """
    返回当前会话生效的所有通知渠道目标列表 `(channel, url, extra_headers)` 与完整配置字典。
    """
    cfg = get_support_store().get_effective_webhook_config(session_id)
    return _build_targets_from_config(cfg), cfg


def dispatch_ticket_webhooks(
    *,
    ticket_code: str,
    customer_email: str,
    question: str,
    reason: str,
    source_channel: str = "web",
    customer_name: str | None = None,
    session_id: str | None = None,
) -> tuple[bool, list[str]]:
    """
    向当前会话生效的所有通知渠道广播新工单提醒。
    """
    targets, cfg = get_configured_webhooks(session_id=session_id)
    if not targets:
        return False, []

    delivered_channels: list[str] = []
    for channel, url, extra_headers in targets:
        payload = build_webhook_payload(
            channel,
            ticket_code=ticket_code,
            customer_email=customer_email,
            question=question,
            reason=reason,
            source_channel=source_channel,
            customer_name=customer_name,
            feishu_secret=cfg.get("feishu_webhook_secret") if channel == "feishu" else None,
            telegram_chat_id=cfg.get("telegram_chat_id") if channel == "telegram" else None,
            whatsapp_to_number=cfg.get("whatsapp_to_number") if channel == "whatsapp" else None,
        )
        ok, _ = _post_json(url, payload, extra_headers=extra_headers or None)
        if ok:
            delivered_channels.append(channel)

    return len(delivered_channels) > 0, delivered_channels


def send_test_webhook(
    webhook_url: str | None = None,
    channel: str = "auto",
    session_id: str | None = None,
    ephemeral_config: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    测试通知渠道连通性：
    - 若传入 `ephemeral_config`（仅内存临时测试模式），直接用该临时配置发送且绝不写入数据库；
    - 否则使用当前会话已保存的配置发送。
    """
    if ephemeral_config:
        # 对临时提交的 URL 字段做严格白名单校验（防 SSRF）
        url_field_map = (
            ("slack", "slack_webhook_url"),
            ("feishu", "feishu_webhook_url"),
            ("wecom", "wecom_webhook_url"),
        )
        for ch, field_name in url_field_map:
            ok_url, err_msg = validate_webhook_url(ch, ephemeral_config.get(field_name, ""))
            if not ok_url:
                return {"delivered": False, "channel": ch, "detail": err_msg}
        cfg = {k: (v or "").strip() for k, v in ephemeral_config.items()}
        targets = _build_targets_from_config(cfg)
    else:
        targets, cfg = get_configured_webhooks(session_id=session_id)

    if webhook_url and webhook_url.strip():
        resolved_channel = detect_webhook_channel(webhook_url, channel)
        ok_url, err_msg = validate_webhook_url(resolved_channel, webhook_url.strip())
        if not ok_url:
            return {"delivered": False, "channel": resolved_channel, "detail": err_msg}
        payload = build_webhook_payload(
            resolved_channel,
            ticket_code="TK-TEST01",
            customer_email="demo-customer@aura-audio.com",
            question="Test webhook alert from DocMind AI Support Console.",
            reason="webhook_connectivity_test",
            source_channel="admin_console",
            feishu_secret=cfg.get("feishu_webhook_secret") if resolved_channel == "feishu" else None,
            telegram_chat_id=cfg.get("telegram_chat_id") if resolved_channel == "telegram" else None,
            whatsapp_to_number=cfg.get("whatsapp_to_number") if resolved_channel == "whatsapp" else None,
        )
        ok, detail = _post_json(webhook_url.strip(), payload)
        return {
            "delivered": ok,
            "channel": resolved_channel,
            "detail": detail,
        }

    if not targets:
        return {
            "delivered": False,
            "channel": "none",
            "detail": "请先填写至少一个通知渠道信息",
        }

    results: list[dict[str, Any]] = []
    for ch, url, extra_headers in targets:
        payload = build_webhook_payload(
            ch,
            ticket_code="TK-TEST01",
            customer_email="demo-customer@aura-audio.com",
            question="Test webhook alert from DocMind AI Support Console.",
            reason="webhook_connectivity_test",
            source_channel="admin_console",
            feishu_secret=cfg.get("feishu_webhook_secret") if ch == "feishu" else None,
            telegram_chat_id=cfg.get("telegram_chat_id") if ch == "telegram" else None,
            whatsapp_to_number=cfg.get("whatsapp_to_number") if ch == "whatsapp" else None,
        )
        ok, detail = _post_json(url, payload, extra_headers=extra_headers or None)
        results.append({"channel": ch, "delivered": ok, "detail": detail})

    return {
        "delivered": any(r["delivered"] for r in results),
        "results": results,
    }


def build_budget_alert_payload(
    channel: str,
    *,
    day: str,
    total_cost_usd: float,
    daily_budget_usd: float,
    ask_count: int,
    daily_max_ask_global: int,
    ratio_pct: float,
    feishu_secret: str | None = None,
    telegram_chat_id: str | None = None,
    whatsapp_to_number: str | None = None,
) -> dict[str, Any]:
    """
    构造「每日预算/额度 80% 预警通知」的多平台消息载荷，复用现有飞书 / 企微 / Telegram / Slack / WhatsApp 渠道。
    """
    cost_line = (
        f"${total_cost_usd:.4f} / ${daily_budget_usd:.2f} USD"
        if daily_budget_usd > 0
        else f"${total_cost_usd:.4f} USD"
    )
    ask_line = (
        f"{ask_count} / {daily_max_ask_global} 次"
        if daily_max_ask_global > 0
        else f"{ask_count} 次"
    )
    title_zh = f"⚠️ [DocMind AI 额度预警] {day} 全站用量已达 {ratio_pct:.1f}%"
    summary_en = (
        f"⚠️ DocMind AI Daily Budget Alert ({day}) — {ratio_pct:.1f}% reached\n"
        f"Cost: {cost_line}\n"
        f"Total Queries: {ask_line}\n"
        f"Action: Auto circuit-breaker will engage at 100%."
    )

    if channel == "feishu":
        payload: dict[str, Any] = {
            "msg_type": "post",
            "content": {
                "post": {
                    "zh_cn": {
                        "title": title_zh,
                        "content": [
                            [{"tag": "text", "text": f"统计日期（UTC）：{day}"}],
                            [{"tag": "text", "text": f"当日估算费用：{cost_line}"}],
                            [{"tag": "text", "text": f"当日全站问答：{ask_line}"}],
                            [{"tag": "text", "text": "说明：达到 100% 时系统将自动开启硬熔断保护，防止账单超支。"}],
                        ],
                    }
                }
            },
        }
        secret = (feishu_secret or "").strip()
        if secret:
            ts = int(time.time())
            payload["timestamp"] = str(ts)
            payload["sign"] = _gen_feishu_sign(secret, ts)
        return payload

    if channel == "wecom":
        md = (
            f"### {title_zh}\n"
            f"> **统计日期（UTC）**：{day}\n"
            f"> **当日估算费用**：`{cost_line}`\n"
            f"> **当日全站问答**：`{ask_line}`\n"
            f"> **保护策略**：达到 100% 时将自动触发硬熔断"
        )
        return {"msgtype": "markdown", "markdown": {"content": md}}

    if channel == "telegram":
        return {
            "chat_id": (telegram_chat_id or "").strip(),
            "parse_mode": "HTML",
            "text": (
                f"⚠️ <b>DocMind AI 额度预警 ({html.escape(day)})</b>\n"
                f"<b>当前进度：</b>{ratio_pct:.1f}%\n"
                f"<b>当日费用：</b>{html.escape(cost_line)}\n"
                f"<b>当日问答：</b>{html.escape(ask_line)}\n"
                f"达到 100% 时系统将自动开启硬熔断保护。"
            ),
        }

    if channel == "whatsapp":
        return {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": (whatsapp_to_number or "").strip(),
            "type": "text",
            "text": {"preview_url": False, "body": summary_en},
        }

    # Slack / Discord / Teams / Custom 通用兼容格式
    return {
        "text": summary_en,
        "blocks": [
            {
                "type": "header",
                "text": {"type": "plain_text", "text": f"⚠️ DocMind AI Budget Alert ({ratio_pct:.1f}%)"},
            },
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Daily Cost:*\n{cost_line}"},
                    {"type": "mrkdwn", "text": f"*Daily Queries:*\n{ask_line}"},
                ],
            },
            {
                "type": "context",
                "elements": [
                    {"type": "mrkdwn", "text": f"UTC Date: {day} · Auto circuit-breaker activates at 100%."}
                ],
            },
        ],
    }


def maybe_send_budget_alert() -> tuple[bool, list[str]]:
    """
    检查当日全站费用或问答次数是否达到预警阈值（默认 80%）。
    若达到且当日尚未发送过预警，则自动复用全局 `.env` 配置的飞书 / Telegram / 企微 / Slack / WhatsApp
    发送一条「额度预警通知」，并写入 SQLite 去重表保证每天只发一次。
    """
    settings = get_settings()
    threshold = float(settings.budget_alert_threshold)
    if threshold <= 0:
        return False, []
    if settings.daily_budget_usd <= 0 and settings.daily_max_ask_global <= 0:
        return False, []

    store = get_support_store()
    usage = store.get_today_global_usage()
    cost_ratio = (
        usage["total_cost_usd"] / settings.daily_budget_usd
        if settings.daily_budget_usd > 0
        else 0.0
    )
    ask_ratio = (
        usage["ask_count"] / settings.daily_max_ask_global
        if settings.daily_max_ask_global > 0
        else 0.0
    )
    max_ratio = max(cost_ratio, ask_ratio)
    if max_ratio < threshold:
        return False, []

    # 仅使用全局运维 Webhook（session_id=None），绝不读取普通访客的体验会话配置
    targets, cfg = get_configured_webhooks(session_id=None)
    if not targets:
        return False, []

    ratio_pct = round(max_ratio * 100, 1)
    detail = f"cost=${usage['total_cost_usd']:.4f}/{settings.daily_budget_usd}, asks={usage['ask_count']}/{settings.daily_max_ask_global}"
    if not store.claim_daily_alert("budget_threshold_alert", detail):
        return False, []

    delivered_channels: list[str] = []
    for channel, url, extra_headers in targets:
        payload = build_budget_alert_payload(
            channel,
            day=usage["day"],
            total_cost_usd=usage["total_cost_usd"],
            daily_budget_usd=settings.daily_budget_usd,
            ask_count=usage["ask_count"],
            daily_max_ask_global=settings.daily_max_ask_global,
            ratio_pct=ratio_pct,
            feishu_secret=cfg.get("feishu_webhook_secret") if channel == "feishu" else None,
            telegram_chat_id=cfg.get("telegram_chat_id") if channel == "telegram" else None,
            whatsapp_to_number=cfg.get("whatsapp_to_number") if channel == "whatsapp" else None,
        )
        ok, _ = _post_json(url, payload, extra_headers=extra_headers or None)
        if ok:
            delivered_channels.append(channel)

    return len(delivered_channels) > 0, delivered_channels
