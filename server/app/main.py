from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from . import accounts, config, jobs, store
from .auth import require_ingest_key
from .routers import auth, collect, dev, insight, query, replay, segments, struggle, users
from .token_auth import Identity, has_issuers, optional_identity, require_viewer


@asynccontextmanager
async def lifespan(app: FastAPI):
    store.connect()
    accounts.ensure_admin()   # 首次启动兜底生成 admin，密码打印在日志里
    jobs.start()
    yield
    jobs.stop()
    # 关闭时落盘，避免留下未合并的 WAL
    try:
        store.connect().execute("CHECKPOINT")
    except Exception:
        pass


app = FastAPI(
    title="用户行为分析平台 API",
    version=config.APP_VERSION,
    description="一期单机形态：DuckDB 嵌入式存储，事件采集与查询口径统一收在此服务。",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    # 登录态走 cookie，跨源请求必须带 credentials，此时 allow_origins 不能是 `*`。
    # 默认白名单见 config.CORS_ORIGINS；把它配成 `*` 会退回无 cookie 的旧行为。
    allow_origins=["*"] if config.CORS_ALLOW_ALL else config.CORS_ORIGINS,
    allow_credentials=not config.CORS_ALLOW_ALL,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(collect.router)
app.include_router(query.router, dependencies=[Depends(require_viewer)])
app.include_router(insight.router, dependencies=[Depends(require_viewer)])
app.include_router(struggle.router, dependencies=[Depends(require_viewer)])
app.include_router(segments.router, dependencies=[Depends(require_viewer)])
app.include_router(replay.router)
app.include_router(users.router)
app.include_router(dev.router)


@app.get("/v1/agg/day", tags=["query"])
def agg_day(days: int = 7, viewer: Identity | None = Depends(require_viewer)):
    """读物化聚合表，供大时间窗看板用；聚合口径与明细查询一致。"""
    cur = store.cursor()
    rows = cur.execute(
        f"""SELECT dt, sum(events) AS events, sum(sessions) AS sessions
            FROM agg_event_day WHERE dt >= current_date - INTERVAL {days} DAY
            GROUP BY 1 ORDER BY 1"""
    ).fetchall()
    return {
        "window_days": days,
        "points": [
            {"dt": str(r[0]), "events": r[1] or 0, "sessions": r[2] or 0} for r in rows
        ],
    }


@app.post("/v1/agg/rebuild", tags=["ops"])
def agg_rebuild(days: int = 30, app_id: str = Depends(require_ingest_key)):
    """手动触发聚合重算（定时任务凌晨 02:30 也会跑一次）。"""
    if not config.ADMIN_ENABLED:
        raise HTTPException(status_code=403, detail="未开启管理接口")
    return {"rows": jobs.rebuild_agg(days), "window_days": days}


@app.get("/health", tags=["ops"])
def health():
    return {
        "status": "ok",
        "version": config.APP_VERSION,
        "db_path": str(config.DB_PATH),
        "events": store.event_count(),
    }


@app.get("/v1/auth/whoami", tags=["ops"])
def auth_whoami(viewer: Identity | None = Depends(optional_identity)):
    """接入方自检用：不带凭证也能看开关状态；带了 token 或登录态会额外解析出身份。"""
    enabled, ingest, read = config.auth_state()
    account_count = sum(1 for _ in accounts.list_users())
    state = {
        "enabled": enabled,
        "ingest": ingest,
        "read": read,
        "token_config": str(config.TOKEN_CONFIG),
        "accounts": account_count,
        "issuers": 1 if has_issuers() else 0,
    }
    if not read:
        return {
            "auth": "disabled",
            "reason": "总开关或读接口开关已关闭（config/auth.yml）",
            "switches": state,
        }
    if not state["issuers"] and not account_count:
        return {
            "auth": "disabled",
            "reason": f"未配签发方（{config.TOKEN_CONFIG.name} 为空）且没有账号，读接口开放",
            "switches": state,
        }
    if viewer is None:
        return {
            "auth": "none",
            "detail": "未带登录态：先 /v1/auth/login 登录，或带 Authorization: Bearer <token>",
            "switches": state,
        }
    return {
        "auth": viewer.claims.get("mode", "token"),
        "issuer": viewer.issuer,
        "user_id": viewer.user_id,
        "name": viewer.name,
        "app_ids": viewer.app_ids,
        "exp": viewer.claims.get("exp"),
        "sub": viewer.claims.get("sub"),
        "switches": state,
    }


@app.get("/v1/dict/events", tags=["query"])
def dict_events(viewer: Identity | None = Depends(require_viewer)):
    """事件字典的临时出口，V1 迁入关系库后由元数据服务提供。"""
    cur = store.cursor()
    rows = cur.execute(
        """SELECT event_name, count(*) AS events, count(DISTINCT session_id) AS sessions
           FROM uv_event GROUP BY 1 ORDER BY 2 DESC"""
    ).fetchall()
    return {"items": [{"event_name": r[0], "events": r[1], "sessions": r[2]} for r in rows]}
