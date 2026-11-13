"""平台账号维护接口（看板「用户管理」页用）。

只有 `role=admin` 的登录态能改账号；鉴权总开关关掉时（本地开发）放行，与读接口口径一致。
口令只在请求体里出现，响应永远不回传 `password_hash`。
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .. import accounts
from ..token_auth import Identity, require_viewer

router = APIRouter(tags=["accounts"])


def require_admin(viewer: Identity | None = Depends(require_viewer)) -> Identity | None:
    if viewer is None:
        return None  # 鉴权已关闭，本地开发直接放行
    if viewer.claims.get("role") != "admin":
        raise HTTPException(status_code=403, detail="只有管理员可以维护账号")
    return viewer


class UserIn(BaseModel):
    username: str
    password: str
    name: str | None = None
    role: str = "viewer"


class UserPatch(BaseModel):
    name: str | None = None
    role: str | None = None
    enabled: bool | None = None
    password: str | None = None


def _public(u: dict) -> dict:
    return {
        "username": u["username"],
        "name": u["name"],
        "role": u["role"],
        "enabled": u["enabled"],
        "last_login_at": u.get("last_login_at"),
    }


@router.get("/v1/accounts")
def list_users(viewer: Identity | None = Depends(require_admin)):
    users = accounts.list_all()
    return {
        "items": [_public(u) for u in users],
        "admins": sum(1 for u in users if u["enabled"] and u["role"] == "admin"),
        "roles": list(accounts.ROLES),
    }


@router.post("/v1/accounts")
def create_user(body: UserIn, viewer: Identity | None = Depends(require_admin)):
    try:
        user = accounts.add_user(body.username, body.password, body.name, body.role)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return _public(user)


@router.patch("/v1/accounts/{username}")
def patch_user(
    username: str, body: UserPatch, viewer: Identity | None = Depends(require_admin)
):
    target = accounts.get(username)
    if not target:
        raise HTTPException(status_code=404, detail="账号不存在")

    admins = accounts.count_admins()
    demote = body.role is not None and body.role != "admin"
    disable = body.enabled is not None and not body.enabled
    if target["role"] == "admin" and admins <= 1 and (demote or disable):
        raise HTTPException(
            status_code=409, detail="这是最后一个可用的管理员，不能停用或降级"
        )

    try:
        user = accounts.update_user(
            username,
            name=body.name,
            role=body.role,
            enabled=body.enabled,
            password=body.password,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return _public(user)


@router.delete("/v1/accounts/{username}")
def delete_user(username: str, viewer: Identity | None = Depends(require_admin)):
    target = accounts.get(username)
    if not target:
        raise HTTPException(status_code=404, detail="账号不存在")
    if target["role"] == "admin" and accounts.count_admins() <= 1:
        raise HTTPException(status_code=409, detail="这是最后一个可用的管理员，不能删除")
    accounts.remove_user(username)
    return {"ok": True}
