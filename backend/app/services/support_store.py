"""
商业化客服工单与会话日志持久化服务（SQLite SupportStore）

职责：
1. 使用 Python 标准库 sqlite3 轻量持久化，无需额外部署数据库服务。
2. 管理两张核心运营表：
   - `handoff_tickets`：转人工工单记录（邮箱、问题、AI 上下文、触发原因、工单状态、Webhook 投递结果）
   - `chat_logs`：每次问答明细日志（模型、检索耗时、Token 用量、估算费用、相似度、是否 AI 自动解决）
3. 提供后台统计汇总接口 `get_analytics_summary()`，计算 AI 解决率、转人工率、总 Token 与累计费用。
"""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import uuid
from contextlib import closing
from datetime import datetime, timedelta, timezone
from typing import Any

from ..config import get_settings


class SupportStore:
    """线程安全的 SQLite 工单与会话日志存储。"""

    def __init__(self, db_path: str | None = None) -> None:
        settings = get_settings()
        if db_path:
            self.db_path = db_path
        else:
            backend_root = os.path.dirname(os.path.dirname(os.path.dirname(__file__)))
            self.db_path = os.path.join(backend_root, settings.support_db_path)

        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        """初始化 SQLite 表结构（幂等）。"""
        with self._lock, closing(self._connect()) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS handoff_tickets (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ticket_code TEXT NOT NULL UNIQUE,
                    session_id TEXT NOT NULL,
                    customer_email TEXT NOT NULL,
                    customer_name TEXT,
                    question TEXT NOT NULL,
                    ai_answer TEXT,
                    reason TEXT NOT NULL DEFAULT 'user_requested',
                    source_channel TEXT NOT NULL DEFAULT 'web',
                    status TEXT NOT NULL DEFAULT 'open',
                    webhook_delivered INTEGER NOT NULL DEFAULT 0,
                    webhook_channels TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS chat_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    question TEXT NOT NULL,
                    answer_preview TEXT NOT NULL,
                    model_used TEXT,
                    retrieval_mode TEXT NOT NULL DEFAULT 'hybrid',
                    retrieval_ms REAL NOT NULL DEFAULT 0.0,
                    total_ms REAL NOT NULL DEFAULT 0.0,
                    prompt_tokens INTEGER NOT NULL DEFAULT 0,
                    completion_tokens INTEGER NOT NULL DEFAULT 0,
                    total_tokens INTEGER NOT NULL DEFAULT 0,
                    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
                    max_similarity REAL,
                    resolved_by_ai INTEGER NOT NULL DEFAULT 1,
                    handoff_reason TEXT,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS session_webhooks (
                    session_id TEXT PRIMARY KEY,
                    slack_webhook_url TEXT NOT NULL DEFAULT '',
                    discord_webhook_url TEXT NOT NULL DEFAULT '',
                    teams_webhook_url TEXT NOT NULL DEFAULT '',
                    custom_webhook_url TEXT NOT NULL DEFAULT '',
                    telegram_bot_token TEXT NOT NULL DEFAULT '',
                    telegram_chat_id TEXT NOT NULL DEFAULT '',
                    whatsapp_phone_number_id TEXT NOT NULL DEFAULT '',
                    whatsapp_access_token TEXT NOT NULL DEFAULT '',
                    whatsapp_to_number TEXT NOT NULL DEFAULT '',
                    feishu_webhook_url TEXT NOT NULL DEFAULT '',
                    feishu_webhook_secret TEXT NOT NULL DEFAULT '',
                    wecom_webhook_url TEXT NOT NULL DEFAULT '',
                    updated_at TEXT NOT NULL
                )
                """
            )
            # 兼容已存在的旧版 session_webhooks 表，自动平滑补齐新增渠道列
            existing_cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(session_webhooks)").fetchall()
            }
            for col in (
                "discord_webhook_url",
                "teams_webhook_url",
                "custom_webhook_url",
                "telegram_bot_token",
                "telegram_chat_id",
                "whatsapp_phone_number_id",
                "whatsapp_access_token",
                "whatsapp_to_number",
            ):
                if col not in existing_cols:
                    conn.execute(
                        f"ALTER TABLE session_webhooks ADD COLUMN {col} TEXT NOT NULL DEFAULT ''"
                    )
            # 线上防刷：持久化记录单 IP 每日各动作（ask / upload 等）配额，服务重启不丢失
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ip_daily_quotas (
                    day TEXT NOT NULL,
                    ip TEXT NOT NULL,
                    action TEXT NOT NULL,
                    count INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (day, ip, action)
                )
                """
            )
            # 线上运维告警去重表：记录每日已触发的告警类型（如 80% 预算预警），防止重复轰炸
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS daily_alerts (
                    day TEXT NOT NULL,
                    alert_type TEXT NOT NULL,
                    detail TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (day, alert_type)
                )
                """
            )
            conn.commit()

    # ------------------------------------------------------------------
    # 会话日志写入与统计
    # ------------------------------------------------------------------

    def record_chat_log(
        self,
        *,
        session_id: str,
        question: str,
        answer: str,
        model_used: str | None,
        retrieval_mode: str = "hybrid",
        retrieval_ms: float = 0.0,
        total_ms: float = 0.0,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        total_tokens: int = 0,
        estimated_cost_usd: float = 0.0,
        max_similarity: float | None = None,
        needs_human_handoff: bool = False,
        handoff_reason: str | None = None,
    ) -> int:
        """记录单次问答的成本、耗时与解决状态。"""
        now = datetime.now(timezone.utc).isoformat()
        preview = (answer or "").strip().replace("\n", " ")[:240]
        resolved_by_ai = 0 if needs_human_handoff else 1

        with self._lock, closing(self._connect()) as conn:
            cur = conn.execute(
                """
                INSERT INTO chat_logs (
                    session_id, question, answer_preview, model_used, retrieval_mode,
                    retrieval_ms, total_ms, prompt_tokens, completion_tokens,
                    total_tokens, estimated_cost_usd, max_similarity,
                    resolved_by_ai, handoff_reason, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    question[:1000],
                    preview,
                    model_used,
                    retrieval_mode,
                    round(float(retrieval_ms), 2),
                    round(float(total_ms), 2),
                    int(prompt_tokens),
                    int(completion_tokens),
                    int(total_tokens),
                    round(float(estimated_cost_usd), 6),
                    max_similarity,
                    resolved_by_ai,
                    handoff_reason,
                    now,
                ),
            )
            conn.commit()
            return int(cur.lastrowid or 0)

    # ------------------------------------------------------------------
    # 转人工工单 CRUD
    # ------------------------------------------------------------------

    def create_ticket(
        self,
        *,
        session_id: str,
        customer_email: str,
        question: str,
        ai_answer: str | None = None,
        reason: str = "user_requested",
        customer_name: str | None = None,
        source_channel: str = "web",
        webhook_delivered: bool = False,
        webhook_channels: list[str] | None = None,
    ) -> dict[str, Any]:
        """创建一条转人工工单并返回完整工单字典。"""
        now = datetime.now(timezone.utc).isoformat()
        ticket_code = f"TK-{uuid.uuid4().hex[:6].upper()}"
        channels_json = json.dumps(webhook_channels or [], ensure_ascii=False)

        with self._lock, closing(self._connect()) as conn:
            cur = conn.execute(
                """
                INSERT INTO handoff_tickets (
                    ticket_code, session_id, customer_email, customer_name,
                    question, ai_answer, reason, source_channel, status,
                    webhook_delivered, webhook_channels, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
                """,
                (
                    ticket_code,
                    session_id,
                    customer_email.strip(),
                    (customer_name or "").strip() or None,
                    question.strip(),
                    (ai_answer or "").strip() or None,
                    reason,
                    source_channel,
                    1 if webhook_delivered else 0,
                    channels_json,
                    now,
                ),
            )
            conn.commit()
            ticket_id = int(cur.lastrowid or 0)

        return {
            "id": ticket_id,
            "ticket_code": ticket_code,
            "session_id": session_id,
            "customer_email": customer_email.strip(),
            "customer_name": (customer_name or "").strip() or None,
            "question": question.strip(),
            "ai_answer": (ai_answer or "").strip() or None,
            "reason": reason,
            "source_channel": source_channel,
            "status": "open",
            "webhook_delivered": webhook_delivered,
            "webhook_channels": webhook_channels or [],
            "created_at": now,
        }

    def list_tickets(
        self, limit: int = 50, session_id: str | None = None
    ) -> list[dict[str, Any]]:
        """按创建时间倒序查询转人工工单列表（传 session_id 时仅返回当前会话工单）。"""
        with self._lock, closing(self._connect()) as conn:
            if session_id:
                rows = conn.execute(
                    "SELECT * FROM handoff_tickets WHERE session_id = ? ORDER BY id DESC LIMIT ?",
                    (session_id, limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM handoff_tickets ORDER BY id DESC LIMIT ?",
                    (limit,),
                ).fetchall()

        items: list[dict[str, Any]] = []
        for row in rows:
            try:
                channels = json.loads(row["webhook_channels"] or "[]")
            except Exception:
                channels = []
            items.append(
                {
                    "id": row["id"],
                    "ticket_code": row["ticket_code"],
                    "session_id": row["session_id"],
                    "customer_email": row["customer_email"],
                    "customer_name": row["customer_name"],
                    "question": row["question"],
                    "ai_answer": row["ai_answer"],
                    "reason": row["reason"],
                    "source_channel": row["source_channel"],
                    "status": row["status"],
                    "webhook_delivered": bool(row["webhook_delivered"]),
                    "webhook_channels": channels if isinstance(channels, list) else [],
                    "created_at": row["created_at"],
                }
            )
        return items

    def update_ticket_status(self, ticket_id: int, status: str) -> dict[str, Any] | None:
        """更新指定工单的状态（open / resolved）。"""
        with self._lock, closing(self._connect()) as conn:
            conn.execute(
                "UPDATE handoff_tickets SET status = ? WHERE id = ?",
                (status, ticket_id),
            )
            conn.commit()
            row = conn.execute(
                "SELECT * FROM handoff_tickets WHERE id = ?",
                (ticket_id,),
            ).fetchone()

        if not row:
            return None
        try:
            channels = json.loads(row["webhook_channels"] or "[]")
        except Exception:
            channels = []
        return {
            "id": row["id"],
            "ticket_code": row["ticket_code"],
            "session_id": row["session_id"],
            "customer_email": row["customer_email"],
            "customer_name": row["customer_name"],
            "question": row["question"],
            "ai_answer": row["ai_answer"],
            "reason": row["reason"],
            "source_channel": row["source_channel"],
            "status": row["status"],
            "webhook_delivered": bool(row["webhook_delivered"]),
            "webhook_channels": channels if isinstance(channels, list) else [],
            "created_at": row["created_at"],
        }

    # ------------------------------------------------------------------
    # 运营监控统计总览
    # ------------------------------------------------------------------

    def get_analytics_summary(
        self, log_limit: int = 30, session_id: str | None = None
    ) -> dict[str, Any]:
        """聚合计算 AI 解决率、成本、Token 与近期会话日志（支持按 session_id 隔离）。"""
        where_clause = " WHERE session_id = ?" if session_id else ""
        params_base: tuple[Any, ...] = (session_id,) if session_id else ()

        with self._lock, closing(self._connect()) as conn:
            agg = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_conversations,
                    COALESCE(SUM(CASE WHEN resolved_by_ai = 1 THEN 1 ELSE 0 END), 0) AS ai_resolved_count,
                    COALESCE(SUM(CASE WHEN resolved_by_ai = 0 THEN 1 ELSE 0 END), 0) AS handoff_triggered_count,
                    COALESCE(SUM(total_tokens), 0) AS total_tokens,
                    COALESCE(SUM(estimated_cost_usd), 0.0) AS total_cost_usd,
                    COALESCE(AVG(retrieval_ms), 0.0) AS avg_retrieval_ms
                FROM chat_logs{where_clause}
                """,
                params_base,
            ).fetchone()

            ticket_agg = conn.execute(
                f"""
                SELECT
                    COUNT(*) AS total_tickets,
                    COALESCE(SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) AS open_tickets
                FROM handoff_tickets{where_clause}
                """,
                params_base,
            ).fetchone()

            log_rows = conn.execute(
                f"SELECT * FROM chat_logs{where_clause} ORDER BY id DESC LIMIT ?",
                (*params_base, log_limit),
            ).fetchall()

        total_conv = int(agg["total_conversations"] or 0)
        ai_resolved = int(agg["ai_resolved_count"] or 0)
        handoff_cnt = int(agg["handoff_triggered_count"] or 0)
        resolution_rate = (
            round((ai_resolved / total_conv) * 100.0, 1) if total_conv > 0 else 100.0
        )

        recent_logs = [
            {
                "id": r["id"],
                "session_id": r["session_id"],
                "question": r["question"],
                "answer_preview": r["answer_preview"],
                "model_used": r["model_used"],
                "retrieval_mode": r["retrieval_mode"],
                "retrieval_ms": float(r["retrieval_ms"] or 0.0),
                "total_ms": float(r["total_ms"] or 0.0),
                "prompt_tokens": int(r["prompt_tokens"] or 0),
                "completion_tokens": int(r["completion_tokens"] or 0),
                "total_tokens": int(r["total_tokens"] or 0),
                "estimated_cost_usd": float(r["estimated_cost_usd"] or 0.0),
                "max_similarity": r["max_similarity"],
                "resolved_by_ai": bool(r["resolved_by_ai"]),
                "handoff_reason": r["handoff_reason"],
                "created_at": r["created_at"],
            }
            for r in log_rows
        ]

        return {
            "total_conversations": total_conv,
            "ai_resolved_count": ai_resolved,
            "handoff_triggered_count": handoff_cnt,
            "ai_resolution_rate": resolution_rate,
            "total_tickets": int(ticket_agg["total_tickets"] or 0),
            "open_tickets": int(ticket_agg["open_tickets"] or 0),
            "total_tokens": int(agg["total_tokens"] or 0),
            "total_cost_usd": round(float(agg["total_cost_usd"] or 0.0), 6),
            "avg_retrieval_ms": round(float(agg["avg_retrieval_ms"] or 0.0), 2),
            "recent_logs": recent_logs,
        }

    # ------------------------------------------------------------------
    # 会话级隔离 Webhook 配置（按 X-Chat-Session-Id 隔离，不回显 .env 密钥）
    # ------------------------------------------------------------------

    _WEBHOOK_KEYS = (
        "slack_webhook_url",
        "discord_webhook_url",
        "teams_webhook_url",
        "custom_webhook_url",
        "telegram_bot_token",
        "telegram_chat_id",
        "whatsapp_phone_number_id",
        "whatsapp_access_token",
        "whatsapp_to_number",
        "feishu_webhook_url",
        "feishu_webhook_secret",
        "wecom_webhook_url",
    )

    def _has_any_channel_configured(self, cfg: dict[str, str]) -> bool:
        """判断配置字典中是否至少启用了一个完整的通知渠道。"""
        if any(
            cfg.get(k)
            for k in (
                "slack_webhook_url",
                "discord_webhook_url",
                "teams_webhook_url",
                "custom_webhook_url",
                "feishu_webhook_url",
                "wecom_webhook_url",
            )
        ):
            return True
        if cfg.get("telegram_bot_token") and cfg.get("telegram_chat_id"):
            return True
        if (
            cfg.get("whatsapp_phone_number_id")
            and cfg.get("whatsapp_access_token")
            and cfg.get("whatsapp_to_number")
        ):
            return True
        return False

    def get_session_webhook_config(self, session_id: str) -> dict[str, str]:
        """
        仅读取当前会话自己在页面保存的通知渠道配置（用于前端回显）。
        绝不回显服务端 .env 中的全局私有 Webhook/密钥，保护多用户体验安全。
        """
        empty = {k: "" for k in self._WEBHOOK_KEYS}
        sid = (session_id or "").strip()
        if not sid:
            return empty

        cols_sql = ", ".join(self._WEBHOOK_KEYS)
        with self._lock, closing(self._connect()) as conn:
            row = conn.execute(
                f"SELECT {cols_sql} FROM session_webhooks WHERE session_id = ?",
                (sid,),
            ).fetchone()

        if not row:
            return empty
        return {k: str(row[k] or "").strip() for k in self._WEBHOOK_KEYS}

    def get_effective_webhook_config(self, session_id: str | None = None) -> dict[str, str]:
        """
        供后端实际推送通知使用：
        - 若当前 session_id 在页面配置了任意完整渠道，优先使用该会话自己的配置；
        - 否则安全回退到服务端 .env 默认配置（仅后端内部使用，不对外回显）。
        """
        if session_id:
            session_cfg = self.get_session_webhook_config(session_id)
            if self._has_any_channel_configured(session_cfg):
                return session_cfg

        settings = get_settings()
        return {
            "slack_webhook_url": (settings.slack_webhook_url or "").strip(),
            "discord_webhook_url": (settings.discord_webhook_url or "").strip(),
            "teams_webhook_url": (settings.teams_webhook_url or "").strip(),
            "custom_webhook_url": (settings.custom_webhook_url or "").strip(),
            "telegram_bot_token": (settings.telegram_bot_token or "").strip(),
            "telegram_chat_id": (settings.telegram_chat_id or "").strip(),
            "whatsapp_phone_number_id": (settings.whatsapp_phone_number_id or "").strip(),
            "whatsapp_access_token": (settings.whatsapp_access_token or "").strip(),
            "whatsapp_to_number": (settings.whatsapp_to_number or "").strip(),
            "feishu_webhook_url": (settings.feishu_webhook_url or "").strip(),
            "feishu_webhook_secret": (settings.feishu_webhook_secret or "").strip(),
            "wecom_webhook_url": (settings.wecom_webhook_url or "").strip(),
        }

    def save_session_webhook_config(
        self, session_id: str, updates: dict[str, str | None]
    ) -> dict[str, str]:
        """将当前会话在页面填写的通知渠道配置隔离保存到 SQLite。"""
        sid = (session_id or "").strip()
        if not sid:
            raise ValueError("session_id is required")

        now = datetime.now(timezone.utc).isoformat()
        current = self.get_session_webhook_config(sid)
        merged = {
            k: (updates[k] or "").strip() if k in updates else current[k]
            for k in self._WEBHOOK_KEYS
        }

        cols_sql = ", ".join(self._WEBHOOK_KEYS)
        placeholders = ", ".join(["?"] * len(self._WEBHOOK_KEYS))
        update_sql = ", ".join(f"{k} = excluded.{k}" for k in self._WEBHOOK_KEYS)

        with self._lock, closing(self._connect()) as conn:
            conn.execute(
                f"""
                INSERT INTO session_webhooks (session_id, {cols_sql}, updated_at)
                VALUES (?, {placeholders}, ?)
                ON CONFLICT(session_id) DO UPDATE SET {update_sql}, updated_at = excluded.updated_at
                """,
                (sid, *(merged[k] for k in self._WEBHOOK_KEYS), now),
            )
            conn.commit()
        return merged

    def clear_session_webhook_config(self, session_id: str) -> None:
        """一键清空当前会话保存的 Webhook 配置。"""
        sid = (session_id or "").strip()
        if not sid:
            return
        with self._lock, closing(self._connect()) as conn:
            conn.execute("DELETE FROM session_webhooks WHERE session_id = ?", (sid,))
            conn.commit()

    def prune_stale_session_webhooks(self, max_age_days: int = 3) -> int:
        """清理超过 max_age_days 天未更新的匿名会话 Webhook 记录，避免长期堆积。"""
        if max_age_days <= 0:
            return 0
        cutoff = (datetime.now(timezone.utc) - timedelta(days=max_age_days)).isoformat()
        with self._lock, closing(self._connect()) as conn:
            cur = conn.execute(
                "DELETE FROM session_webhooks WHERE updated_at < ?",
                (cutoff,),
            )
            conn.commit()
            return int(cur.rowcount or 0)

    # ------------------------------------------------------------------
    # 线上防刷：单 IP 每日配额与全站当日费用统计
    # ------------------------------------------------------------------

    def check_and_increment_ip_daily_quota(
        self,
        ip: str,
        action: str,
        limit: int,
    ) -> tuple[bool, int]:
        """
        原子校验并累加单 IP 在当日（UTC 自然日）的某项操作次数。
        返回 `(is_allowed, current_count)`：
        - 若当前计数已 >= limit，不累加并返回 `(False, current_count)`
        - 否则计数 +1 并持久化返回 `(True, new_count)`
        """
        if limit <= 0:
            return True, 0
        day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        ip_key = (ip or "unknown").strip() or "unknown"
        act_key = (action or "ask").strip() or "ask"

        with self._lock, closing(self._connect()) as conn:
            row = conn.execute(
                "SELECT count FROM ip_daily_quotas WHERE day = ? AND ip = ? AND action = ?",
                (day, ip_key, act_key),
            ).fetchone()
            current = int(row["count"]) if row else 0
            if current >= limit:
                return False, current

            new_count = current + 1
            conn.execute(
                """
                INSERT INTO ip_daily_quotas (day, ip, action, count)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(day, ip, action) DO UPDATE SET count = excluded.count
                """,
                (day, ip_key, act_key, new_count),
            )
            conn.commit()
            return True, new_count

    def get_today_global_usage(self) -> dict[str, Any]:
        """
        汇总当日（UTC 自然日）全站问答总次数与估算总费用（USD），
        供全站每日硬预算熔断（DAILY_BUDGET_USD / DAILY_MAX_ASK_GLOBAL）使用。
        """
        day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        day_prefix = f"{day}%"
        with self._lock, closing(self._connect()) as conn:
            row = conn.execute(
                """
                SELECT
                    COUNT(*) AS ask_count,
                    COALESCE(SUM(estimated_cost_usd), 0.0) AS total_cost_usd
                FROM chat_logs
                WHERE created_at LIKE ?
                """,
                (day_prefix,),
            ).fetchone()
            return {
                "day": day,
                "ask_count": int(row["ask_count"] or 0),
                "total_cost_usd": round(float(row["total_cost_usd"] or 0.0), 6),
            }

    def claim_daily_alert(self, alert_type: str, detail: str = "") -> bool:
        """
        原子抢占当日（UTC 自然日）某类运维告警的发送资格，确保同一告警每天最多触发一次。
        返回 True 表示本次成功抢占（应当发送告警），False 表示今日已发送过。
        """
        day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, closing(self._connect()) as conn:
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO daily_alerts (day, alert_type, detail, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (day, (alert_type or "budget").strip(), detail[:500], now),
            )
            conn.commit()
            return int(cur.rowcount or 0) > 0


# 全局单例访问器
_support_store: SupportStore | None = None


def get_support_store() -> SupportStore:
    """获取全局 SQLite SupportStore 单例。"""
    global _support_store
    if _support_store is None:
        _support_store = SupportStore()
    return _support_store
