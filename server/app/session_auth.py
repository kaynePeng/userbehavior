"""平台自身的登录态：HMAC 签名的会话 cookie。

不引入后端 session 存储——单机单进程，把 `username|exp|签名` 塞进 httpOnly cookie
就够了，服务端无状态、重启不掉登录。签名密钥来自 `UB_SESSION_SECRET` 或
`data/session_secret`（首次启动生成，删掉即让所有会话失效）。

cookie 属性：HttpOnly（JS 读不到）、SameSite=Lax（跨站请求不带）、Path=/、
Max-Age 7 天，滚动续期（剩余不足 3 天时自动续）。HTTP 环境下不加 Secure，
HTTPS 部署时把 `UB_COOKIE_SECURE=1` 打开。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
import time
from pathlib import Path

from fastapi import Response

from . import config

COOKIE = "ub_session"
MAX_AGE = 7 * 24 * 3600          # 7 天
REFRESH_WHEN_BELOW = 3 * 24 * 3600  # 剩余不足 3 天就续期
_SECRET_PATH: Path = config.SERVER_DIR / "data" / "session_secret"


def _secret() -> bytes:
    raw = os.environ.get("UB_SESSION_SECRET", "").strip()
    if raw:
        return raw.encode("utf-8")
    try:
        if _SECRET_PATH.exists():
            value = _SECRET_PATH.read_text(encoding="utf-8").strip()
            if value:
                return value.encode("utf-8")
        value = secrets.token_urlsafe(32)
        _SECRET_PATH.parent.mkdir(parents=True, exist_ok=True)
        _SECRET_PATH.write_text(value, encoding="utf-8")
        return value.encode("utf-8")
    except Exception as exc:  # 目录不可写时退化成进程内随机密钥（重启掉登录，但不停服）
        print(f"[ub] 会话密钥落盘失败（{exc}），本次使用临时密钥", flush=True)
        return secrets.token_urlsafe(32).encode("utf-8")


def _sign(username: str, exp: int) -> str:
    msg = f"{username}|{exp}".encode("utf-8")
    digest = hmac.new(_secret(), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def issue(username: str) -> str:
    exp = int(time.time()) + MAX_AGE
    return f"{username}|{exp}|{_sign(username, exp)}"


def parse(value: str | None) -> tuple[str, int] | None:
    """校验签名与过期，返回 (username, 剩余秒数)。"""
    if not value or value.count("|") != 2:
        return None
    username, exp_str, sig = value.split("|")
    try:
        exp = int(exp_str)
    except ValueError:
        return None
    if not hmac.compare_digest(sig, _sign(username, exp)):
        return None
    remaining = exp - int(time.time())
    if remaining <= 0:
        return None
    return username, remaining


def set_cookie(response: Response, username: str) -> None:
    response.set_cookie(
        COOKIE,
        issue(username),
        max_age=MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=os.environ.get("UB_COOKIE_SECURE", "0") == "1",
        path="/",
    )


def clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE, path="/")
