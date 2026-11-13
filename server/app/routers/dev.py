from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .. import config, store
from ..auth import require_ingest_key
from ..seed import seed

router = APIRouter(tags=["dev"])


class SqlIn(BaseModel):
    sql: str
    limit: int = 100


@router.post("/v1/dev/seed")
def dev_seed(days: int = 7, users: int = 3000, seed_value: int = 20261112,
             app_id: str = Depends(require_ingest_key)):
    """演示数据入口。生产环境把 UB_ADMIN_ENABLED 置 0 即关闭。"""
    if not config.ADMIN_ENABLED:
        raise HTTPException(status_code=404, detail="未开启")
    if not 1 <= days <= 30 or not 100 <= users <= 200000:
        raise HTTPException(status_code=400, detail="days 取 1–30，users 取 100–200000")
    return seed(days, users, seed_value)


@router.post("/v1/dev/sql")
def dev_sql(body: SqlIn, app_id: str = Depends(require_ingest_key)):
    """临时 SQL 通道，仅供排查。库被 api 进程独占写锁，外部进程连不上，
    所以临时查询必须回到服务进程内执行。生产环境关掉 UB_ADMIN_ENABLED 即失效。"""
    if not config.ADMIN_ENABLED:
        raise HTTPException(status_code=404, detail="未开启")
    limit = max(1, min(body.limit, 1000))
    try:
        cur = store.cursor()
        cur.execute(body.sql)
        rows = cur.fetchmany(limit)
        cols = [d[0] for d in cur.description] if cur.description else []
        return {
            "columns": cols,
            "rows": [
                [v.isoformat() if hasattr(v, "isoformat") else v for v in r] for r in rows
            ],
            "truncated": len(rows) == limit,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"{type(exc).__name__}: {exc}")
