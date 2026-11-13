"""会话回放分片的收与取。

分片本体是 rrweb 事件 JSON，压缩后落盘在 REPLAY_DIR/<session>/<chunk>.json.gz，
库里只留索引（replay_index），所以库体积不受回放影响——这也是方案里"回放不进列存"的落地点。
"""
import gzip
import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .. import config, store
from ..auth import require_ingest_key
from ..token_auth import Identity, require_viewer

router = APIRouter(tags=["replay"])


def _chunk_path(session_id: str, chunk_no: int):
    safe = "".join(c for c in session_id if c.isalnum() or c in "_-")[:64]
    if not safe:
        raise HTTPException(status_code=400, detail="session_id 非法")
    return config.REPLAY_DIR / safe / f"{chunk_no:05d}.json.gz"


def _local(ts: str | None):
    """SDK 传的是带 Z 的 UTC 时间，统一换算成本地无时区时间再入库。"""
    if not ts:
        return None
    dt = datetime.fromisoformat(ts)
    return dt.astimezone().replace(tzinfo=None) if dt.tzinfo else dt


@router.post("/v1/replay/{session_id}/chunk")
async def put_chunk(session_id: str, request: Request, app_id: str = Depends(require_ingest_key)):
    body = await request.json()
    events = body.get("events") or []
    if not events:
        raise HTTPException(status_code=400, detail="events 不能为空")
    chunk_no = int(body.get("chunk_no") or 0)
    path = _chunk_path(session_id, chunk_no)
    path.parent.mkdir(parents=True, exist_ok=True)

    raw = json.dumps(events, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path.write_bytes(gzip.compress(raw))

    started = _local(body.get("started_at"))
    ended = _local(body.get("ended_at"))
    row = [
        (
            session_id,
            chunk_no,
            str(path),
            len(raw),
            started,
            ended,
            len(events),
            datetime.now(),
            app_id,
        )
    ]
    with store.write_lock():
        # 老库的 replay_index 没带主键约束，先删同号分片再插，保证重传不会累积脏行
        store.connect().execute(
            "DELETE FROM replay_index WHERE session_id = ? AND chunk_no = ?",
            [session_id, chunk_no],
        )
        store.insert_rows(
            "INSERT INTO replay_index (session_id, chunk_no, path, bytes, started_at, ended_at, event_count, created_at, app_id) VALUES (?,?,?,?,?,?,?,?,?)",
            row,
        )
    return {"session_id": session_id, "chunk_no": chunk_no, "events": len(events), "bytes": len(raw)}


@router.get("/v1/replay/list")
def replay_list(
    days: int = Query(7),
    limit: int = Query(20),
    viewer: Identity | None = Depends(require_viewer),
):
    limit = max(1, min(limit, 100))
    cur = store.cursor()
    rows = cur.execute(
        f"""SELECT session_id, count(*) AS chunks, sum(event_count) AS events, sum(bytes) AS bytes,
                   min(started_at) AS started_at, max(ended_at) AS ended_at, max(created_at) AS created_at
            FROM replay_index
            WHERE created_at >= current_timestamp - INTERVAL {days} DAY
            GROUP BY 1 ORDER BY 7 DESC LIMIT {limit}"""
    ).fetchall()
    return {
        "items": [
            {
                "session_id": r[0],
                "chunks": r[1],
                "events": r[2],
                "bytes": r[3],
                "started_at": r[4].isoformat() if r[4] else None,
                "ended_at": r[5].isoformat() if r[5] else None,
            }
            for r in rows
        ]
    }


@router.get("/v1/replay/{session_id}")
def replay_meta(session_id: str, viewer: Identity | None = Depends(require_viewer)):
    cur = store.cursor()
    rows = cur.execute(
        """SELECT chunk_no, path, event_count, bytes, started_at, ended_at FROM replay_index
           WHERE session_id = ? ORDER BY chunk_no""",
        [session_id],
    ).fetchall()
    if not rows:
        raise HTTPException(status_code=404, detail="该会话没有回放")
    return {
        "session_id": session_id,
        "chunks": [
            {
                "chunk_no": r[0],
                "events": r[2],
                "bytes": r[3],
                "started_at": r[4].isoformat() if r[4] else None,
                "ended_at": r[5].isoformat() if r[5] else None,
            }
            for r in rows
        ],
        "total_events": sum(r[2] for r in rows),
    }


@router.get("/v1/replay/{session_id}/events")
def replay_events(session_id: str, viewer: Identity | None = Depends(require_viewer)):
    """播放器一次取全部分片，拼成 rrweb 事件数组。"""
    cur = store.cursor()
    rows = cur.execute(
        "SELECT chunk_no, path FROM replay_index WHERE session_id = ? ORDER BY chunk_no",
        [session_id],
    ).fetchall()
    if not rows:
        raise HTTPException(status_code=404, detail="该会话没有回放")
    out = []
    for _, path in rows:
        try:
            data = gzip.decompress(open(path, "rb").read()).decode("utf-8")
            out.extend(json.loads(data))
        except Exception:
            continue
    if not out:
        raise HTTPException(status_code=500, detail="分片读取失败")
    return {"session_id": session_id, "events": out}
