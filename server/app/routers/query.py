from fastapi import APIRouter, HTTPException, Query

from .. import store

router = APIRouter(tags=["query"])

# 所有时间条件都收敛在服务层，前端只传 days，避免各页面口径不一
_WINDOW = "current_timestamp - INTERVAL {days} DAY"
_UID = "coalesce(user_id, anon_id)"


def _days(days: int) -> int:
    if not 1 <= days <= 365:
        raise HTTPException(status_code=400, detail="days 取值范围 1–365")
    return days


@router.get("/v1/events/overview")
def overview(days: int = Query(7)):
    d = _days(days)
    cur = store.cursor()
    where = _WINDOW.format(days=d)
    total = cur.execute(
        f"""SELECT count(*) AS events,
                   count(DISTINCT {_UID}) AS users,
                   count(DISTINCT session_id) AS sessions
            FROM uv_event WHERE event_time >= {where}"""
    ).fetchone()
    top = cur.execute(
        f"""SELECT event_name, count(*) AS events, count(DISTINCT {_UID}) AS users
            FROM uv_event WHERE event_time >= {where}
            GROUP BY 1 ORDER BY 2 DESC LIMIT 10"""
    ).fetchall()
    events = total[0] or 0
    return {
        "window_days": d,
        "events": events,
        "users": total[1] or 0,
        "sessions": total[2] or 0,
        "events_per_user": round(events / total[1], 2) if total[1] else 0,
        "top_events": [
            {
                "event_name": r[0],
                "events": r[1],
                "users": r[2],
                "event_share": round(r[1] / events * 100, 1) if events else 0,
            }
            for r in top
        ],
    }


@router.get("/v1/events/trend")
def trend(days: int = Query(7), event_name: str | None = None):
    d = _days(days)
    cur = store.cursor()
    cond = f"event_time >= {_WINDOW.format(days=d)}"
    param = []
    if event_name:
        cond += " AND event_name = ?"
        param = [event_name]
    rows = cur.execute(
        f"""SELECT CAST(event_time AS DATE) AS dt,
                   count(*) AS events,
                   count(DISTINCT {_UID}) AS users
            FROM uv_event WHERE {cond}
            GROUP BY 1 ORDER BY 1""",
        param,
    ).fetchall()
    return {
        "window_days": d,
        "event_name": event_name,
        "points": [
            {"dt": str(r[0]), "events": r[1], "users": r[2]} for r in rows
        ],
    }


@router.get("/v1/funnel")
def funnel(
    steps: str = Query(..., description="逗号分隔的事件名，按漏斗顺序"),
    days: int = Query(7),
):
    d = _days(days)
    names = [s.strip() for s in steps.split(",") if s.strip()]
    if len(names) < 2:
        raise HTTPException(status_code=400, detail="漏斗至少需要两个步骤")
    if len(names) > 8:
        raise HTTPException(status_code=400, detail="漏斗最多八个步骤")
    for n in names:
        if not n.replace("_", "").replace(".", "").isalnum():
            raise HTTPException(status_code=400, detail=f"非法事件名：{n}")

    cur = store.cursor()
    cols = ",\n           ".join(
        f"min(event_time) FILTER (WHERE event_name = ?) AS t{i}"
        for i in range(len(names))
    )
    placeholders = ", ".join(["?"] * len(names))
    # 口径：按用户取各步骤首次发生时间，且必须严格按顺序发生，才算进入下一步
    counts = ",\n           ".join(
        [
            "count(*) FILTER (WHERE t0 IS NOT NULL) AS s0"
        ]
        + [
            f"count(*) FILTER (WHERE t{i} > t{i - 1}) AS s{i}"
            for i in range(1, len(names))
        ]
    )
    sql = f"""
        WITH firsts AS (
            SELECT {_UID} AS uid,
                   {cols}
            FROM uv_event
            WHERE event_time >= {_WINDOW.format(days=d)}
              AND event_name IN ({placeholders})
            GROUP BY 1
        )
        SELECT {counts} FROM firsts WHERE uid IS NOT NULL
    """
    row = cur.execute(sql, names + names).fetchone()

    result = []
    prev = None
    first = row[0] or 0
    for i, name in enumerate(names):
        n = row[i] or 0
        result.append(
            {
                "step": i + 1,
                "event_name": name,
                "users": n,
                "step_rate": round(n / prev * 100, 1) if prev else None,
                "overall_rate": round(n / first * 100, 2) if first else 0,
                "lost": (prev - n) if prev else None,
            }
        )
        prev = n
    return {"window_days": d, "enter_users": first, "steps": result}


@router.get("/v1/retention")
def retention(days: int = Query(14)):
    d = _days(days)
    cur = store.cursor()
    sql = f"""
        WITH firsts AS (
            SELECT {_UID} AS uid, min(CAST(event_time AS DATE)) AS d0
            FROM uv_event
            WHERE event_time >= current_timestamp - INTERVAL {d + 7} DAY
            GROUP BY 1
        ),
        daily AS (
            SELECT DISTINCT {_UID} AS uid, CAST(event_time AS DATE) AS dt
            FROM uv_event
            WHERE event_time >= current_timestamp - INTERVAL {d + 7} DAY
        )
        SELECT f.d0,
               count(DISTINCT f.uid) AS cohort,
               count(DISTINCT f.uid) FILTER (WHERE a.dt = f.d0 + 1) AS d1,
               count(DISTINCT f.uid) FILTER (WHERE a.dt = f.d0 + 3) AS d3,
               count(DISTINCT f.uid) FILTER (WHERE a.dt = f.d0 + 7) AS d7,
               count(DISTINCT f.uid) FILTER (WHERE a.dt = f.d0 + 14) AS d14
        FROM firsts f
        LEFT JOIN daily a ON a.uid = f.uid
        WHERE f.d0 >= current_date - INTERVAL {d} DAY
        GROUP BY f.d0
        ORDER BY f.d0
    """
    rows = cur.execute(sql).fetchall()

    def pct(num, den):
        return round(num / den * 100, 1) if den else None

    return {
        "window_days": d,
        "cohorts": [
            {
                "cohort": str(r[0]),
                "users": r[1],
                "d1": pct(r[2], r[1]),
                "d3": pct(r[3], r[1]),
                "d7": pct(r[4], r[1]),
                "d14": pct(r[5], r[1]),
            }
            for r in rows
        ],
    }


@router.get("/v1/sessions/recent")
def recent_sessions(days: int = Query(7), limit: int = Query(20)):
    d = _days(days)
    limit = max(1, min(limit, 100))
    cur = store.cursor()
    rows = cur.execute(
        f"""SELECT session_id,
                   any_value({_UID}) AS uid,
                   min(event_time) AS started_at,
                   max(event_time) AS ended_at,
                   count(*) AS event_count,
                   any_value(platform) AS platform,
                   any_value(channel) AS channel
            FROM uv_event
            WHERE event_time >= {_WINDOW.format(days=d)}
            GROUP BY 1
            ORDER BY 3 DESC
            LIMIT {limit}"""
    ).fetchall()
    return {
        "items": [
            {
                "session_id": r[0],
                "uid": r[1],
                "started_at": r[2].isoformat(),
                "ended_at": r[3].isoformat(),
                "event_count": r[4],
                "platform": r[5],
                "channel": r[6],
            }
            for r in rows
        ]
    }


@router.get("/v1/sessions/{session_id}/timeline")
def session_timeline(session_id: str):
    cur = store.cursor()
    rows = cur.execute(
        """SELECT event_time, event_name, page_id, element_id, props_json
           FROM uv_event WHERE session_id = ?
           ORDER BY event_time LIMIT 500""",
        [session_id],
    ).fetchall()
    if not rows:
        raise HTTPException(status_code=404, detail="会话不存在")
    return {
        "session_id": session_id,
        "events": [
            {
                "event_time": r[0].isoformat(),
                "event_name": r[1],
                "page_id": r[2],
                "element_id": r[3],
                "props": r[4],
            }
            for r in rows
        ],
    }
