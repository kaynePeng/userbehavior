import json
import time
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import config, store
from ..auth import require_ingest_key

router = APIRouter(tags=["collect"])


class EventIn(BaseModel):
    event_id: str = Field(min_length=1, max_length=64)
    event_name: str = Field(min_length=1, max_length=96)
    event_time: datetime
    session_id: str = Field(min_length=1, max_length=64)
    user_id: str | None = None
    anon_id: str | None = None
    platform: str | None = None
    channel: str | None = None
    app_version: str | None = None
    page_id: str | None = None
    page_url: str | None = None
    element_id: str | None = None
    is_new_user: bool | None = None
    props: dict | None = None


class BatchIn(BaseModel):
    events: list[EventIn]


class BatchOut(BaseModel):
    accepted: int
    wrote: int
    dropped: int
    elapsed_ms: int


@router.post("/v1/collect", response_model=BatchOut)
def collect(batch: BatchIn, app_id: str = Depends(require_ingest_key)) -> BatchOut:
    """批量上报。单批上限由 UB_BATCH_LIMIT 控制，超限整批拒绝，便于客户端立刻重试拆包。
    鉴权：必须带 X-API-Key；app_id 取 X-App-Id 请求头，缺省用密钥映射的来源名。"""
    n = len(batch.events)
    if n == 0:
        raise HTTPException(status_code=400, detail="events 不能为空")
    if n > config.BATCH_LIMIT:
        raise HTTPException(
            status_code=413,
            detail=f"单批事件数 {n} 超过上限 {config.BATCH_LIMIT}",
        )

    started = time.perf_counter()
    # 与 event_time 保持同一种时间基准：库里统一存本地无时区时间（与 seed、看板展示一致）。
    # 之前用 utcnow 会导致客户端上报本地时间时被判为"超前 8 小时"而整批丢弃。
    now = datetime.now()
    rows = []
    dropped = 0
    for e in batch.events:
        # SDK 发的是带 Z 的 UTC 时间，要换算成本地时间再落库，否则会和 now 差 8 小时
        et = e.event_time.astimezone().replace(tzinfo=None) if e.event_time.tzinfo else e.event_time
        # 时间不允许显著超前，容忍 5 分钟时钟漂移
        if (et - now).total_seconds() > 300:
            dropped += 1
            continue
        rows.append(
            (
                e.event_id,
                e.event_name,
                et,
                now,
                e.user_id,
                e.anon_id,
                e.session_id,
                e.platform,
                e.channel,
                e.app_version,
                e.page_id,
                e.page_url,
                e.element_id,
                e.is_new_user,
                json.dumps(e.props, ensure_ascii=False) if e.props else None,
                app_id,
            )
        )

    if not rows:
        return BatchOut(accepted=n, wrote=0, dropped=dropped, elapsed_ms=0)

    sql = """
        INSERT OR REPLACE INTO uv_event
        (event_id, event_name, event_time, ingest_time, user_id, anon_id, session_id,
         platform, channel, app_version, page_id, page_url, element_id, is_new_user, props_json, app_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    store.insert_rows(sql, rows)

    return BatchOut(
        accepted=n,
        wrote=len(rows),
        dropped=dropped,
        elapsed_ms=int((time.perf_counter() - started) * 1000),
    )
