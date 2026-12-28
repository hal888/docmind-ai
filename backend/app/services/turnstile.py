"""
Cloudflare Turnstile 无感人机校验服务（服务端二次校验）

设计原则：
1. 默认按需开启（Opt-in）：当后端 `.env` 未配置 `TURNSTILE_SECRET_KEY` 时自动放行，
   不影响本地开发与自动化单测。
2. 线上配置 `TURNSTILE_SECRET_KEY` 后，强制校验 `POST /upload` 与 `POST /tickets` 请求头
   `X-Turnstile-Token`，通过 Cloudflare 官方 `siteverify` 接口核验令牌有效性，
   彻底阻挡 curl / Python 等自动化脚本刷文档与刷工单。
"""

from __future__ import annotations

import json
import logging
import urllib.parse
import urllib.request
from typing import Annotated

from fastapi import Header, HTTPException, Request

from ..config import get_settings
from .ip_rate_limit import client_ip

logger = logging.getLogger(__name__)

# Cloudflare Turnstile 官方令牌核验接口
TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def verify_turnstile_token(
    token: str | None,
    remote_ip: str | None = None,
    *,
    secret_key: str | None = None,
    timeout: float = 6.0,
) -> tuple[bool, str]:
    """
    调用 Cloudflare Turnstile siteverify 接口核验前端无感生成的令牌。

    返回 `(is_valid, reason)`：
    - 若未配置 `TURNSTILE_SECRET_KEY`，直接返回 `(True, "disabled")`
    - 若缺少令牌，返回 `(False, "missing_token")`
    - 若核验通过，返回 `(True, "ok")`
    - 若核验失败或网络异常，返回 `(False, error_detail)`
    """
    secret = (
        secret_key
        if secret_key is not None
        else (get_settings().turnstile_secret_key or "")
    ).strip()
    if not secret:
        return True, "disabled"

    cleaned_token = (token or "").strip()
    if not cleaned_token:
        return False, "missing_token"

    form_data: dict[str, str] = {
        "secret": secret,
        "response": cleaned_token,
    }
    if remote_ip and remote_ip != "unknown":
        form_data["remoteip"] = remote_ip

    encoded = urllib.parse.urlencode(form_data).encode("utf-8")
    req = urllib.request.Request(
        TURNSTILE_VERIFY_URL,
        data=encoded,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
            data = json.loads(raw) if raw else {}
            if isinstance(data, dict) and data.get("success") is True:
                return True, "ok"
            codes = data.get("error-codes") if isinstance(data, dict) else None
            return False, f"verify_failed:{codes or 'unknown'}"
    except Exception as exc:
        logger.warning("Cloudflare Turnstile verification request failed: %s", exc)
        return False, f"network_error:{exc}"


def require_turnstile(
    request: Request,
    x_turnstile_token: Annotated[str | None, Header()] = None,
) -> None:
    """
    FastAPI 路由依赖：在开启 Turnstile 时校验 `X-Turnstile-Token` 请求头。
    校验失败抛出 HTTP 403，阻止自动化脚本继续消耗后端解析与通知资源。
    """
    ok, reason = verify_turnstile_token(x_turnstile_token, client_ip(request))
    if not ok:
        logger.info(
            "Blocked request %s %s by Turnstile (%s)",
            request.method,
            request.url.path,
            reason,
        )
        raise HTTPException(
            status_code=403,
            detail="人机安全校验未通过，请刷新页面后重试 / Human verification failed. Please retry.",
        )
