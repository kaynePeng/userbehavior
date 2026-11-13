"""接入鉴权。

只保护「写」接口（事件上报、回放分片、dev 调试口）；查询接口保持内网开放，
因为看板是纯前端 SPA、没有登录态，给读接口加 key 等于把看板一起关掉。
读接口对外暴露前应先补平台自身的登录/权限，那是另一件事。
"""
import secrets

from fastapi import Header, HTTPException

from . import config


def require_ingest_key(
    x_api_key: str | None = Header(default=None),
    x_app_id: str | None = Header(default=None),
) -> str:
    """校验 X-API-Key，返回本次请求的 app_id（落库用于区分接入方）。

    - `config/auth.json` 的 `enabled`/`ingest` 关掉时：直接放行，app_id 取请求头或 anonymous；
    - 没配密钥（理论上不会，config 会自动生成）：放行，app_id 取请求头或 default；
    - 缺请求头：401，并带 WWW-Authenticate，便于客户端识别是鉴权问题；
    - 密钥不匹配：403。逐个 compare_digest，避免用字典查找泄露时序差异。
    """
    _, ingest_enabled, _ = config.auth_state()
    if not ingest_enabled:
        return (x_app_id or "").strip() or "anonymous"

    if not config.API_KEYS:
        return (x_app_id or "").strip() or "default"

    if not x_api_key:
        raise HTTPException(
            status_code=401,
            detail="缺少 X-API-Key 请求头",
            headers={"WWW-Authenticate": "ApiKey"},
        )

    matched_app: str | None = None
    for key, app in config.API_KEYS.items():
        if secrets.compare_digest(key, x_api_key):
            matched_app = app
            break
    if matched_app is None:
        raise HTTPException(status_code=403, detail="X-API-Key 无效")

    return (x_app_id or "").strip() or matched_app
