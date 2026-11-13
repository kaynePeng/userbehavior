"""第三方 token 鉴权：配置驱动，默认不启用。

`server/config/trusted_tokens.json` 里声明「信任哪些系统签发的 token」。列表为空时
读接口保持开放（和一期一样，看板不需要登录）；一旦配置了颁发者，读接口就必须带
`Authorization: Bearer <token>`。

设计取舍：
- 每个颁发者单独声明算法白名单，算法不从 token 头里取（防 alg=none / RS256→HS256 混淆）；
  HS256 用共享密钥，RS256/ES256 用 PEM 公钥或 JWKS 地址，公钥方案下对方也无法伪造我们的 token。
- `exp` 默认必需，`iss` / `aud` 若配置则强校验，只允许小幅时钟偏移。
- 断言映射到身份：`user_claim` 取用户标识，`app_ids` 声明这个 token 能看哪些 app 的数据。
- 配置文件按 mtime 热加载，改配置不用重启（当前进程是 UB_RELOAD=0 的固定进程）。

配置示例见同目录 `trusted_tokens.example.json`。
"""
from __future__ import annotations

import os
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

import jwt
from fastapi import Header, HTTPException, Request, Response

from . import accounts, config, session_auth


@dataclass
class Identity:
    """一次已验签的身份。"""

    issuer: str
    user_id: str | None
    name: str | None
    app_ids: list[str] = field(default_factory=list)
    claims: dict = field(default_factory=dict)


@dataclass
class _Issuer:
    name: str
    algorithms: list[str]
    issuer: str | None = None
    audience: str | None = None
    secret: str | None = None
    public_key: str | None = None
    jwks_url: str | None = None
    user_claim: str = "sub"
    name_claim: str | None = "name"
    app_ids: list[str] = field(default_factory=list)
    leeway: int = 30
    require_exp: bool = True
    enabled: bool = True


_lock = threading.Lock()
_cache: dict = {"mtime": None, "issuers": [], "path": None}


def _read_env_or_file(raw: dict, env_key: str, file_key: str) -> str | None:
    """支持三种写法：直接内联、从环境变量读、从文件读（公钥推荐文件）。"""
    env_name = raw.get(env_key)
    if env_name:
        value = os.environ.get(env_name)
        if not value:
            print(f"[ub] 警告：{env_key}={env_name} 未设置，该颁发者将被跳过", flush=True)
            return None
        return value.strip()
    if raw.get("secret") or raw.get("public_key"):
        return str(raw.get("secret") or raw.get("public_key")).strip()
    path_key = file_key
    p = raw.get(path_key)
    if p:
        path = Path(p)
        if not path.is_absolute():
            path = config.SERVER_DIR / p
        try:
            return path.read_text(encoding="utf-8").strip()
        except Exception as exc:
            print(f"[ub] 警告：读取 {path} 失败（{exc}），该颁发者将被跳过", flush=True)
    return None


def _as_list(value) -> list[str]:
    """把配置值规整成字符串列表。

    YAML 里列表可以写成 `[HS256]`、`- HS256`，也可以用逗号分隔的字符串。
    写成裸标量（`algorithms: HS256`）时按单元素处理——否则 `for a in "HS256"`
    会按字符拆成 ['H','S','2','5','6']，算法白名单静默失效。
    """
    if value is None:
        return []
    if isinstance(value, str):
        return [v.strip() for v in value.split(",") if v.strip()]
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if str(v).strip()]
    return [str(value).strip()]


def _parse(raw: dict) -> _Issuer | None:
    name = str(raw.get("name") or raw.get("issuer") or "").strip()
    if not name:
        print("[ub] 警告：某个颁发者缺少 name，已跳过", flush=True)
        return None

    algorithms = _as_list(raw.get("algorithms"))
    if not algorithms:
        print(f"[ub] 警告：{name} 未声明 algorithms，已跳过（不允许凭 token 头自选算法）", flush=True)
        return None
    if any(a.lower() in ("none", "") for a in algorithms):
        print(f"[ub] 警告：{name} 的 algorithms 含 none，已跳过", flush=True)
        return None

    symmetric = any(a.startswith("HS") for a in algorithms)
    secret = _read_env_or_file(raw, "secret_env", "secret_file")
    public_key = None if symmetric else _read_env_or_file(raw, "public_key_env", "public_key_file")
    jwks_url = raw.get("jwks_url")
    if symmetric and not secret:
        print(f"[ub] 警告：{name} 用对称算法但没配 secret_env，已跳过", flush=True)
        return None
    if symmetric and secret and len(secret.encode("utf-8")) < 32:
        # RFC 7518 建议 HS256 密钥不短于 32 字节；短了不是不能用，是抗暴力破解能力差
        print(
            f"[ub] 警告：{name} 的 HS256 密钥只有 {len(secret.encode('utf-8'))} 字节，"
            "建议 ≥32 字节（RFC 7518）",
            flush=True,
        )
    if not symmetric and not public_key and not jwks_url:
        print(f"[ub] 警告：{name} 用非对称算法但没配 public_key_env/public_key_file/jwks_url，已跳过", flush=True)
        return None

    return _Issuer(
        name=name,
        algorithms=algorithms,
        issuer=str(raw.get("issuer") or "").strip() or None,
        audience=str(raw.get("audience") or "").strip() or None,
        secret=secret,
        public_key=public_key,
        jwks_url=str(jwks_url).strip() if jwks_url else None,
        user_claim=str(raw.get("user_claim") or "sub").strip(),
        name_claim=(str(raw.get("name_claim")).strip() if raw.get("name_claim") else None),
        app_ids=_as_list(raw.get("app_ids")),
        leeway=int(raw.get("leeway", 30)),
        require_exp=bool(raw.get("require_exp", True)),
        enabled=bool(raw.get("enabled", True)),
    )


def _load_issuers() -> list[_Issuer]:
    """读配置；文件没变就复用，变了（mtime）立即生效，不用重启。"""
    path = config.resolve_config_path(config.TOKEN_CONFIG)
    try:
        mtime = path.stat().st_mtime if path.exists() else None
    except Exception:
        mtime = None

    with _lock:
        if _cache["path"] == str(path) and _cache["mtime"] == mtime:
            return _cache["issuers"]

        issuers: list[_Issuer] = []
        if mtime is None:
            if _cache["path"] != str(path):
                print(f"[ub] 未找到 {path}，读接口保持开放", flush=True)
        else:
            try:
                data = config.load_config_file(path)
                for raw in data.get("issuers") or []:
                    parsed = _parse(raw)
                    if parsed and parsed.enabled:
                        issuers.append(parsed)
                if issuers:
                    print(f"[ub] 读接口已启用 token 鉴权：{', '.join(i.name for i in issuers)}", flush=True)
            except Exception as exc:
                print(f"[ub] 警告：解析 {path} 失败（{exc}），本次按「无颁发者」处理", flush=True)
                issuers = []

        _cache.update(path=str(path), mtime=mtime, issuers=issuers)
        return issuers


def has_issuers() -> bool:
    return bool(_load_issuers())


_jwks_clients: dict[str, jwt.PyJWKClient] = {}


def _verify(iss: _Issuer, token: str) -> dict:
    key = iss.public_key
    if iss.jwks_url:
        client = _jwks_clients.get(iss.jwks_url)
        if client is None:
            client = jwt.PyJWKClient(iss.jwks_url, cache_keys=True, lifespan=300, timeout=5)
            _jwks_clients[iss.jwks_url] = client
        key = client.get_signing_key_from_jwt(token).key
    elif iss.secret:
        key = iss.secret

    options: dict = {}
    if iss.require_exp:
        options["require"] = ["exp"]

    return jwt.decode(
        token,
        key,
        algorithms=iss.algorithms,
        audience=iss.audience,
        issuer=iss.issuer,
        leeway=iss.leeway,
        options=options or None,
    )


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=401,
        detail=detail,
        headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
    )


def verify_token(token: str) -> Identity:
    """按配置验签。iss 能匹配到某个颁发者就只验它，否则逐个试（每个都钉死自己的算法）。"""
    issuers = _load_issuers()
    if not issuers:
        raise _unauthorized("未配置任何可选签发方，读接口本应开放")

    try:
        unverified = jwt.decode(token, options={"verify_signature": False})
    except Exception:
        raise _unauthorized("token 格式不合法")
    token_iss = str(unverified.get("iss") or "").strip()

    candidates = [i for i in issuers if i.issuer and i.issuer == token_iss] or issuers

    last_error: str = "签名校验失败"
    for iss in candidates:
        try:
            claims = _verify(iss, token)
            return Identity(
                issuer=iss.name,
                user_id=str(claims.get(iss.user_claim)) if claims.get(iss.user_claim) is not None else None,
                name=str(claims.get(iss.name_claim)) if iss.name_claim and claims.get(iss.name_claim) else None,
                app_ids=iss.app_ids,
                claims=claims,
            )
        except jwt.ExpiredSignatureError:
            last_error = "token 已过期"
        except jwt.ImmatureSignatureError:
            last_error = "token 尚未生效（nbf）"
        except jwt.InvalidAudienceError:
            last_error = "token 的 aud 不被接受"
        except jwt.InvalidIssuerError:
            last_error = "token 的 iss 不被信任"
        except jwt.InvalidAlgorithmError:
            last_error = f"token 的签名算法不在允许列表（{', '.join(iss.algorithms)}）"
        except Exception as exc:
            last_error = f"签名校验失败（{type(exc).__name__}）"

    raise _unauthorized(last_error)


def require_viewer(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
) -> Identity | None:
    """读接口依赖：会话 cookie 或 Bearer token，任一通过即可。

    - `config/auth.yml` 的 `enabled`/`read` 关掉 → 直接开放（返回 None）；
    - 既没配签发方、也没建账号 → 同样开放（一期默认行为）；
    - 其余情况必须带登录态：显式 Bearer token 优先，其次 `ub_session` cookie。
    """
    _, _, read_enabled = config.auth_state()
    if not read_enabled:
        return None

    if authorization:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token.strip():
            raise HTTPException(
                status_code=401,
                detail="Authorization 头格式应为 Bearer <token>",
                headers={"WWW-Authenticate": "Bearer"},
            )
        return verify_token(token.strip())

    sess = session_auth.parse(request.cookies.get(session_auth.COOKIE))
    if sess:
        username, remaining = sess
        user = accounts.find(username)
        if user:
            if remaining < session_auth.REFRESH_WHEN_BELOW:
                session_auth.set_cookie(response, username)  # 滚动续期
            return Identity(
                issuer="session",
                user_id=user["username"],
                name=user["name"],
                app_ids=[],
                claims={"mode": "session", "role": user["role"]},
            )
        session_auth.clear_cookie(response)

    if not has_issuers() and not accounts.has_users():
        return None

    raise HTTPException(
        status_code=401,
        detail="需要登录：请先在 /login 登录，或携带可信签发方签发的 token",
        headers={"WWW-Authenticate": 'Bearer realm="userbehavior"'},
    )


def optional_identity(
    request: Request,
    response: Response,
    authorization: str | None = Header(default=None),
) -> Identity | None:
    """自检类接口用：能认出身份就返回，认不出返回 None，不抛 401。"""
    try:
        return require_viewer(request, response, authorization)
    except HTTPException:
        return None
