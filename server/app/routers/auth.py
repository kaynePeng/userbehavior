"""平台自身的登录接口（看板用）。"""
import time
from collections import defaultdict, deque

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from .. import accounts, config, session_auth
from ..token_auth import Identity, has_issuers

router = APIRouter(tags=["auth"])

# 登录失败限流：同一账号 10 分钟内失败 5 次就锁 10 分钟。
# 内存计数即可——单进程、重启清零可以接受，目的是挡住口令爆破而不是精确计费。
_WINDOW = 600
_LIMIT = 5
_fails: dict[str, deque] = defaultdict(deque)


class LoginIn(BaseModel):
    username: str
    password: str


def _guard(username: str) -> None:
    q = _fails[username]
    now = time.time()
    while q and now - q[0] > _WINDOW:
        q.popleft()
    if len(q) >= _LIMIT:
        wait = int(_WINDOW - (now - q[0]))
        raise HTTPException(
            status_code=429,
            detail=f"登录失败过于频繁，请 {max(1, wait // 60)} 分钟后再试",
            headers={"Retry-After": str(max(1, wait))},
        )


def _record_fail(username: str) -> None:
    _fails[username].append(time.time())


@router.post("/v1/auth/login")
def login(body: LoginIn, response: Response):
    username = body.username.strip()
    if not username or not body.password:
        raise HTTPException(status_code=422, detail="账号和密码都要填")
    _guard(username)

    user = accounts.authenticate(username, body.password)
    if not user:
        _record_fail(username)
        # 不区分「账号不存在」和「密码错」，避免被用来枚举账号
        raise HTTPException(status_code=401, detail="账号或密码不正确")

    _fails.pop(username, None)
    session_auth.set_cookie(response, user["username"])
    return {
        "username": user["username"],
        "name": user["name"],
        "role": user["role"],
        "expires_in": session_auth.MAX_AGE,
    }


@router.post("/v1/auth/logout")
def logout(response: Response):
    session_auth.clear_cookie(response)
    return {"ok": True}


def _current(request: Request, response: Response) -> Identity | None:
    """会话 cookie 或 Bearer token 都算通过；签名 token 优先。"""
    auth = request.headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        from ..token_auth import verify_token

        return verify_token(auth.split(" ", 1)[1].strip())

    sess = session_auth.parse(request.cookies.get(session_auth.COOKIE))
    if not sess:
        return None
    username, remaining = sess
    user = accounts.find(username)
    if not user:
        session_auth.clear_cookie(response)
        return None
    if remaining < session_auth.REFRESH_WHEN_BELOW:
        session_auth.set_cookie(response, username)  # 滚动续期
    return Identity(
        issuer="session",
        user_id=user["username"],
        name=user["name"],
        app_ids=[],
        claims={"mode": "session", "role": user["role"]},
    )


@router.get("/v1/auth/me")
def me(request: Request, response: Response):
    """前端进门时先打这个：200 表示可以进，401 表示要登录。"""
    enabled, _ingest, read = config.auth_state()
    if not read:
        return {"auth": "disabled", "reason": "鉴权总开关已关闭", "switches": {"enabled": enabled, "read": read}}

    ident = _current(request, response)
    if ident:
        return {
            "auth": ident.claims.get("mode", "token"),
            "username": ident.user_id,
            "name": ident.name,
            "role": ident.claims.get("role"),
            "issuer": ident.issuer,
            "app_ids": ident.app_ids,
        }

    # 既没配签发方、也没建账号时，读接口按「开放」处理（一期默认行为）
    if not has_issuers() and not accounts.has_users():
        return {"auth": "disabled", "reason": "未配置账号与签发方，读接口开放"}

    raise HTTPException(
        status_code=401,
        detail="需要登录",
        headers={"WWW-Authenticate": 'Bearer realm="userbehavior"'},
    )
