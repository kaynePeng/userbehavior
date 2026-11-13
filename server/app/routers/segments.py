"""可复用人群（分群）。

定义存成一段受限的规则 JSON，不存 SQL —— 规则只允许四种模板：
- cart_no_pay   做过某事件且没做某收口事件（例如 cart.add 且无 pay.success）
- high_freq     窗口内事件数 ≥ N
- repeat_visit  窗口内会话数 ≥ N
- event_only    做过某事件至少 N 次

成员每次查询现算（不物化成员表），规模按天写 uv_segment_snapshot 供画趋势。
"""
import datetime
import json
import uuid

from fastapi import APIRouter, Body, HTTPException, Query

from .. import store

router = APIRouter(tags=["segments"])

_UID = "coalesce(user_id, anon_id)"
_TEMPLATES = {"cart_no_pay", "high_freq", "repeat_visit", "event_only"}


def _days(days: int) -> int:
    if not 1 <= days <= 365:
        raise HTTPException(status_code=400, detail="days 取值范围 1–365")
    return days


def _check_event_name(name: str) -> str:
    if not name or not isinstance(name, str):
        raise HTTPException(status_code=400, detail="event_name 必填")
    if not name.replace("_", "").replace(".", "").isalnum():
        raise HTTPException(status_code=400, detail=f"非法事件名：{name}")
    return name


def _norm_rule(raw: dict) -> dict:
    if not isinstance(raw, dict):
        raise HTTPException(status_code=400, detail="rule 必须是对象")
    tpl = raw.get("template")
    if tpl not in _TEMPLATES:
        raise HTTPException(status_code=400, detail=f"template 只支持 {', '.join(sorted(_TEMPLATES))}")
    rule = {"template": tpl, "days": _days(int(raw.get("days") or 7))}

    if tpl == "cart_no_pay":
        rule["event_name"] = _check_event_name(raw.get("event_name"))
        rule["exclude_event"] = _check_event_name(raw.get("exclude_event"))
    elif tpl == "event_only":
        rule["event_name"] = _check_event_name(raw.get("event_name"))
        rule["min_count"] = max(1, min(int(raw.get("min_count") or 1), 1000))
    elif tpl == "high_freq":
        rule["min_events"] = max(1, min(int(raw.get("min_events") or 20), 100000))
    elif tpl == "repeat_visit":
        rule["min_sessions"] = max(1, min(int(raw.get("min_sessions") or 2), 10000))
    return rule


def _window(days: int, end_offset: int = 0) -> str:
    """end_offset 用于算历史快照：窗口整体往前移 N 天。"""
    if end_offset:
        return (
            f"event_time >= current_timestamp - INTERVAL {days + end_offset} DAY "
            f"AND event_time < current_timestamp - INTERVAL {end_offset} DAY"
        )
    return f"event_time >= current_timestamp - INTERVAL {days} DAY"


def _sql(rule: dict, end_offset: int = 0, with_identity: bool = False):
    """返回 (sql, params)。with_identity=True 时返回成员明细，否则只返回人数。"""
    win = _window(rule["days"], end_offset)
    tpl = rule["template"]
    params: list = []
    cols = ""
    conds: list[str] = []

    if tpl == "cart_no_pay":
        cols = ", count(*) FILTER (WHERE event_name = ?) AS hit, count(*) FILTER (WHERE event_name = ?) AS exc"
        params += [rule["event_name"], rule["exclude_event"]]
        conds += ["hit >= 1", "exc = 0"]
    elif tpl == "event_only":
        cols = ", count(*) FILTER (WHERE event_name = ?) AS hit"
        params += [rule["event_name"]]
        conds += [f"hit >= {rule['min_count']}"]
    elif tpl == "high_freq":
        conds += [f"ev >= {rule['min_events']}"]
    elif tpl == "repeat_visit":
        conds += [f"se >= {rule['min_sessions']}"]

    if with_identity:
        tail = (
            f"""SELECT uid, ev, se, first_seen, last_seen, pf, ch, ch2
                FROM u WHERE {' AND '.join(conds) or 'true'}
                ORDER BY ev DESC LIMIT {{limit}}"""
        )
    else:
        tail = f"SELECT count(*) FROM u WHERE {' AND '.join(conds) or 'true'}"

    select_cols = (
        f"{_UID} AS uid, count(*) AS ev, count(DISTINCT session_id) AS se, "
        "min(event_time) AS first_seen, max(event_time) AS last_seen, "
        "any_value(platform) AS pf, any_value(channel) AS ch, "
        "any_value(app_version) AS ch2" if with_identity else
        f"{_UID} AS uid, count(*) AS ev, count(DISTINCT session_id) AS se"
    )
    sql = (
        f"WITH u AS (SELECT {select_cols}{cols} FROM uv_event "
        f"WHERE {win} AND {_UID} IS NOT NULL GROUP BY 1) {tail}"
    )
    return sql, params


def _size(rule: dict, end_offset: int = 0) -> int:
    sql, params = _sql(rule, end_offset)
    return store.cursor().execute(sql, params).fetchone()[0] or 0


@router.get("/v1/segments/list")
def list_segments(days: int = Query(7)):
    """已有分群 + 每个分群当前的成员数；顺带补今天的规模快照。"""
    d = _days(days)
    cur = store.cursor()
    rows = cur.execute(
        "SELECT segment_id, name, rule_json, created_at, created_by FROM uv_segment ORDER BY created_at"
    ).fetchall()
    items = []
    for r in rows:
        try:
            rule = _norm_rule(json.loads(r[2]))
        except HTTPException:
            continue
        items.append(
            {
                "segment_id": r[0],
                "name": r[1],
                "rule": rule,
                "created_at": r[3].isoformat() if r[3] else None,
                "created_by": r[4],
                "users": _size(rule),
            }
        )
    # 今天这条快照顺手落一下，趋势图才有当日点
    if items:
        _write_snapshot({i["segment_id"]: i["users"] for i in items})
    return {"window_days": d, "items": items}


def _write_snapshot(sizes: dict[str, int]) -> None:
    today = datetime.date.today()
    with store.write_lock():
        store.connect().execute(
            "DELETE FROM uv_segment_snapshot WHERE dt = ?", [today]
        )
        rows = [(sid, today, n) for sid, n in sizes.items()]
        store.insert_rows(
            "INSERT INTO uv_segment_snapshot (segment_id, dt, users) VALUES (?,?,?)", rows
        )


@router.post("/v1/segments")
def create_segment(payload: dict = Body(...)):
    name = (payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="分群名称不能为空")
    rule = _norm_rule(payload.get("rule") or {})
    sid = f"seg_{uuid.uuid4().hex[:8]}"
    with store.write_lock():
        store.connect().execute(
            "INSERT INTO uv_segment (segment_id, name, rule_json, created_at, created_by) VALUES (?,?,?,?,?)",
            [sid, name, json.dumps(rule, ensure_ascii=False), datetime.datetime.now(), payload.get("created_by") or "admin"],
        )
    return {"segment_id": sid, "name": name, "rule": rule, "users": _size(rule)}


@router.delete("/v1/segments/{segment_id}")
def delete_segment(segment_id: str):
    with store.write_lock():
        conn = store.connect()
        conn.execute("DELETE FROM uv_segment WHERE segment_id = ?", [segment_id])
        conn.execute("DELETE FROM uv_segment_snapshot WHERE segment_id = ?", [segment_id])
    return {"deleted": segment_id}


def _load(segment_id: str) -> tuple[str, dict]:
    row = store.cursor().execute(
        "SELECT name, rule_json FROM uv_segment WHERE segment_id = ?", [segment_id]
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="分群不存在")
    return row[0], _norm_rule(json.loads(row[1]))


@router.get("/v1/segments/{segment_id}/members")
def segment_members(segment_id: str, limit: int = Query(20), days: int | None = Query(None)):
    """分群成员明细。days 只用来覆盖展示窗口，不改变分群定义。"""
    name, rule = _load(segment_id)
    if days:
        rule = {**rule, "days": _days(days)}
    limit = max(1, min(limit, 200))
    sql, params = _sql(rule, 0, with_identity=True)
    rows = store.cursor().execute(sql.format(limit=limit), params).fetchall()
    return {
        "segment_id": segment_id,
        "name": name,
        "rule": rule,
        "users": _size(rule),
        "members": [
            {
                "uid": r[0],
                "events": r[1],
                "sessions": r[2],
                "first_seen": r[3].isoformat() if r[3] else None,
                "last_seen": r[4].isoformat() if r[4] else None,
                "platform": r[5],
                "channel": r[6],
                "app_version": r[7],
            }
            for r in rows
        ],
    }


@router.get("/v1/segments/{segment_id}/trend")
def segment_trend(segment_id: str, days: int = Query(7)):
    """规模趋势：优先用已落库的快照，缺的日期现算一遍并补写。"""
    name, rule = _load(segment_id)
    d = _days(days)
    cur = store.cursor()
    have = {
        r[0]: r[1]
        for r in cur.execute(
            f"SELECT dt, users FROM uv_segment_snapshot WHERE segment_id = ? AND dt >= current_date - INTERVAL {d} DAY",
            [segment_id],
        ).fetchall()
    }
    today = datetime.date.today()
    points = []
    filled = {}
    for back in range(d, -1, -1):
        dt = today - datetime.timedelta(days=back)
        if dt in have:
            n = have[dt]
        else:
            n = _size(rule, end_offset=back)
            filled[dt] = n
        points.append({"dt": str(dt), "users": n})

    if filled:
        with store.write_lock():
            conn = store.connect()
            for dt, n in filled.items():
                conn.execute(
                    "INSERT OR REPLACE INTO uv_segment_snapshot (segment_id, dt, users) VALUES (?,?,?)",
                    [segment_id, dt, n],
                )
    return {"segment_id": segment_id, "name": name, "rule": rule, "points": points}


def membership_for_uid(uid: str) -> list[dict]:
    """给用户细查用：这个 uid 落在哪些分群里。规则少、uid 单点查询，逐条判即可。"""
    cur = store.cursor()
    rows = cur.execute("SELECT segment_id, name, rule_json FROM uv_segment ORDER BY created_at").fetchall()
    out = []
    for r in rows:
        try:
            rule = _norm_rule(json.loads(r[2]))
        except HTTPException:
            continue
        win = _window(rule["days"])
        tpl = rule["template"]
        if tpl == "cart_no_pay":
            sql = (
                f"""SELECT count(*) FILTER (WHERE event_name = ?) AS hit,
                           count(*) FILTER (WHERE event_name = ?) AS exc
                    FROM uv_event WHERE {_UID} = ? AND {win}"""
            )
            params = [rule["event_name"], rule["exclude_event"], uid]
        elif tpl == "event_only":
            sql = f"SELECT count(*) FILTER (WHERE event_name = ?), 0 FROM uv_event WHERE {_UID} = ? AND {win}"
            params = [rule["event_name"], uid]
            row = cur.execute(sql, params).fetchone()
            if row and row[0] >= rule["min_count"]:
                out.append({"segment_id": r[0], "name": r[1]})
            continue
        else:
            sql = f"SELECT count(*), count(DISTINCT session_id) FROM uv_event WHERE {_UID} = ? AND {win}"
            params = [uid]
            row = cur.execute(sql, params).fetchone()
            if not row:
                continue
            if tpl == "high_freq" and row[0] >= rule["min_events"]:
                out.append({"segment_id": r[0], "name": r[1]})
            elif tpl == "repeat_visit" and row[1] >= rule["min_sessions"]:
                out.append({"segment_id": r[0], "name": r[1]})
            continue
        row = cur.execute(sql, params).fetchone()
        if row and row[0] >= 1 and row[1] == 0:
            out.append({"segment_id": r[0], "name": r[1]})
    return out
