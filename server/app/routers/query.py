import datetime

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


# 事件分析允许的分组维度都在这张白名单里，避免把任意列传进 SQL
_BREAKDOWN_DIMS = {
    "channel": "channel",
    "platform": "platform",
    "page_id": "page_id",
    "app_version": "app_version",
    "event_name": "event_name",
    "session_id": "session_id",
}


@router.get("/v1/events/query")
def events_query(
    days: int = Query(7),
    event_name: str | None = None,
    group_by: str | None = Query(None, description="channel / platform / page_id / app_version / event_name"),
    granularity: str = Query("day", description="day | hour"),
    limit: int = Query(12),
):
    """事件分析：一条趋势 + 一张分组明细，口径与 /v1/events/trend 一致。"""
    d = _days(days)
    if granularity not in ("day", "hour"):
        raise HTTPException(status_code=400, detail="granularity 只支持 day / hour")
    if granularity == "hour" and d > 14:
        raise HTTPException(status_code=400, detail="按小时看趋势时 days 不能超过 14")
    if group_by in ("", None):
        group_by = None
    if group_by is not None and group_by not in _BREAKDOWN_DIMS:
        raise HTTPException(
            status_code=400, detail=f"group_by 只支持 {', '.join(_BREAKDOWN_DIMS)}"
        )
    limit = max(1, min(limit, 50))

    cur = store.cursor()
    cond = f"event_time >= {_WINDOW.format(days=d)}"
    param = []
    if event_name:
        cond += " AND event_name = ?"
        param.append(event_name)

    bucket = "date_trunc('hour', event_time)" if granularity == "hour" else "CAST(event_time AS DATE)"
    series = cur.execute(
        f"""SELECT {bucket} AS bucket,
                   count(*) AS events,
                   count(DISTINCT {_UID}) AS users,
                   count(DISTINCT session_id) AS sessions
            FROM uv_event WHERE {cond}
            GROUP BY 1 ORDER BY 1""",
        param,
    ).fetchall()

    total = cur.execute(
        f"""SELECT count(*) AS events,
                   count(DISTINCT {_UID}) AS users,
                   count(DISTINCT session_id) AS sessions
            FROM uv_event WHERE {cond}""",
        param,
    ).fetchone()
    events_total = total[0] or 0

    breakdown = []
    if group_by:
        col = _BREAKDOWN_DIMS[group_by]
        rows = cur.execute(
            f"""SELECT coalesce(CAST({col} AS VARCHAR), '未标注') AS grp,
                       count(*) AS events,
                       count(DISTINCT {_UID}) AS users,
                       count(DISTINCT session_id) AS sessions
                FROM uv_event WHERE {cond}
                GROUP BY 1 ORDER BY 2 DESC LIMIT {limit}""",
            param,
        ).fetchall()
        breakdown = [
            {
                "value": r[0],
                "events": r[1],
                "users": r[2],
                "sessions": r[3],
                "event_share": round(r[1] / events_total * 100, 1) if events_total else 0,
            }
            for r in rows
        ]

    return {
        "window_days": d,
        "event_name": event_name,
        "group_by": group_by,
        "granularity": granularity,
        "totals": {
            "events": events_total,
            "users": total[1] or 0,
            "sessions": total[2] or 0,
            "events_per_user": round(events_total / total[1], 2) if total[1] else 0,
        },
        "points": [
            {
                "ts": r[0].isoformat() if granularity == "hour" else str(r[0]),
                "events": r[1],
                "users": r[2],
                "sessions": r[3],
            }
            for r in series
        ],
        "breakdown": breakdown,
    }


@router.get("/v1/events/recent")
def events_recent(limit: int = Query(10)):
    """实时事件流：按落库时间倒序取最近若干条，前端轮询即可。"""
    limit = max(1, min(limit, 100))
    cur = store.cursor()
    rows = cur.execute(
        f"""SELECT event_time, ingest_time, event_name, {_UID} AS uid,
                   session_id, page_id, platform, channel, element_id
            FROM uv_event
            ORDER BY ingest_time DESC, event_time DESC
            LIMIT {limit}"""
    ).fetchall()
    return {
        "items": [
            {
                "event_time": r[0].isoformat(),
                "ingest_time": r[1].isoformat(),
                "event_name": r[2],
                "uid": r[3],
                "session_id": r[4],
                "page_id": r[5],
                "platform": r[6],
                "channel": r[7],
                "element_id": r[8],
            }
            for r in rows
        ]
    }


def _funnel_steps(row, names):
    """把一行 count 结果摊成步骤列表，口径：严格顺序 + 用户首次触达。"""
    first = row[0] or 0
    steps = []
    prev = None
    for i, name in enumerate(names):
        n = row[i] or 0
        steps.append(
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
    return first, steps


def _funnel_row(cur, names, d, extra_cond="", extra_params=()):
    cols = ",\n                   ".join(
        f"min(event_time) FILTER (WHERE event_name = ?) AS t{i}"
        for i in range(len(names))
    )
    counts = ",\n                   ".join(
        ["count(*) FILTER (WHERE t0 IS NOT NULL) AS s0"]
        + [f"count(*) FILTER (WHERE t{i} > t{i - 1}) AS s{i}" for i in range(1, len(names))]
    )
    placeholders = ", ".join(["?"] * len(names))
    sql = f"""
        WITH firsts AS (
            SELECT {_UID} AS uid,
                   {cols}
            FROM uv_event
            WHERE event_time >= {_WINDOW.format(days=d)}
              AND event_name IN ({placeholders})
              {extra_cond}
            GROUP BY 1
        )
        SELECT {counts} FROM firsts WHERE uid IS NOT NULL
    """
    return cur.execute(sql, names + names + list(extra_params)).fetchone()


_FUNNEL_GROUP_DIMS = {"channel": "channel", "platform": "platform", "app_version": "app_version"}


@router.get("/v1/funnel")
def funnel(
    steps: str = Query(..., description="逗号分隔的事件名，按漏斗顺序"),
    days: int = Query(7),
    group_by: str | None = Query(None, description="channel / platform；留空只返回整体漏斗"),
    group_limit: int = Query(6),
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

    if group_by in ("", None):
        group_by = None
    if group_by is not None and group_by not in _FUNNEL_GROUP_DIMS:
        raise HTTPException(
            status_code=400, detail=f"group_by 只支持 {', '.join(_FUNNEL_GROUP_DIMS)}"
        )
    group_limit = max(1, min(group_limit, 12))

    cur = store.cursor()
    row = _funnel_row(cur, names, d)
    first, step_list = _funnel_steps(row, names)

    out = {
        "window_days": d,
        "steps_name": names,
        "enter_users": first,
        "steps": step_list,
    }

    if group_by:
        col = _FUNNEL_GROUP_DIMS[group_by]
        dims = cur.execute(
            f"""SELECT coalesce(CAST({col} AS VARCHAR), '未标注') AS grp,
                       count(DISTINCT session_id) AS sessions
                FROM uv_event
                WHERE event_time >= {_WINDOW.format(days=d)}
                  AND event_name IN ({', '.join(['?'] * len(names))})
                GROUP BY 1 ORDER BY 2 DESC LIMIT {group_limit}""",
            names,
        ).fetchall()
        groups = []
        for g in dims:
            # 每个分组各自跑一遍漏斗：同一用户跨渠道时会在多个组里各算一次，口径写在 note 里
            grows = _funnel_row(cur, names, d, f"AND {col} = ?", (g[0],))
            gfirst, gsteps = _funnel_steps(grows, names)
            groups.append(
                {
                    "name": g[0],
                    "sessions": g[1],
                    "enter_users": gfirst,
                    "steps": gsteps,
                }
            )
        out["group_by"] = group_by
        out["groups"] = groups

    return out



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

    today = datetime.date.today()

    def ratio(num, den, d0, age):
        """cohort 还没攒够 N 天就返回 None，避免把「观察不到」显示成 0% 留存。"""
        if d0 + datetime.timedelta(days=age) > today:
            return None
        return pct(num, den)

    return {
        "window_days": d,
        "cohorts": [
            {
                "cohort": str(r[0]),
                "users": r[1],
                "d1": ratio(r[2], r[1], r[0], 1),
                "d3": ratio(r[3], r[1], r[0], 3),
                "d7": ratio(r[4], r[1], r[0], 7),
                "d14": ratio(r[5], r[1], r[0], 14),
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
