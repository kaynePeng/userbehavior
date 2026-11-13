-- 用户行为分析平台 · 一期表结构（DuckDB）
-- 设计原则：事件流是唯一事实源，会话与用户表由事件派生，聚合结果按天物化。
-- DuckDB 没有独立的分区语法，靠 event_time 上的 zonemap 裁剪 + 按月导出 Parquet 控制体积。

CREATE TABLE IF NOT EXISTS uv_event (
    event_id     VARCHAR  PRIMARY KEY,       -- 端上生成的唯一 ID，配合 INSERT OR REPLACE 做幂等
    event_name   VARCHAR  NOT NULL,          -- 三段式命名：页面.对象.动作
    event_time   TIMESTAMP NOT NULL,         -- 事件发生时间（UTC）
    ingest_time  TIMESTAMP NOT NULL,         -- 服务端接收时间
    user_id      VARCHAR,                    -- 登录用户；未登录为空
    anon_id      VARCHAR,                    -- 匿名设备号
    session_id   VARCHAR  NOT NULL,
    platform     VARCHAR,                    -- web / h5 / mp / ios / android
    channel      VARCHAR,                    -- 渠道来源
    app_version  VARCHAR,
    page_id      VARCHAR,                    -- 页面标识
    page_url     VARCHAR,
    element_id   VARCHAR,                    -- 触发元素
    is_new_user  BOOLEAN,
    props_json   VARCHAR,                    -- 其余属性，仅用于展示，不做聚合条件
    app_id       VARCHAR                     -- 接入方标识：密钥映射或 X-App-Id 请求头
);

CREATE TABLE IF NOT EXISTS uv_session (
    session_id   VARCHAR PRIMARY KEY,
    user_id      VARCHAR,
    anon_id      VARCHAR,
    started_at   TIMESTAMP,
    ended_at     TIMESTAMP,
    duration_s   INTEGER,
    page_views   INTEGER,
    event_count  INTEGER,
    platform     VARCHAR,
    channel      VARCHAR,
    app_version  VARCHAR,
    entry_page   VARCHAR,
    exit_page    VARCHAR,
    is_bounce    BOOLEAN,
    has_error    BOOLEAN,
    replay_path  VARCHAR                     -- 回放分片位置，分片本身不进库
);

-- 按天物化的聚合结果；由定时任务写入，看板优先查它
CREATE TABLE IF NOT EXISTS agg_event_day (
    dt           DATE,
    event_name   VARCHAR,
    platform     VARCHAR,
    channel      VARCHAR,
    users        INTEGER,
    events       INTEGER,
    sessions     INTEGER
);

-- 卡点打标结果，规则扫描产出
CREATE TABLE IF NOT EXISTS struggle_tag (
    dt           DATE,
    session_id   VARCHAR,
    tag_type     VARCHAR,
    target       VARCHAR,
    hit_count    INTEGER,
    impact_users INTEGER
);

-- 回放索引：分片文件落在 REPLAY_DIR，库里只记位置与元信息
CREATE TABLE IF NOT EXISTS replay_index (
    session_id   VARCHAR,
    chunk_no     INTEGER,
    path         VARCHAR,
    bytes        BIGINT,
    started_at   TIMESTAMP,
    ended_at     TIMESTAMP,
    event_count  INTEGER,
    created_at   TIMESTAMP,
    app_id       VARCHAR,                    -- 上传分片的接入方
    PRIMARY KEY (session_id, chunk_no)
);
