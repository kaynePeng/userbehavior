# 变更记录

格式参照 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号按[语义化版本](https://semver.org/lang/zh-CN/)。

对外接入请按版本消费：不兼容的字段或接口调整记在 `Changed` / `Removed` 下，并在条目里写清迁移方式。

## [Unreleased]

### Added

- 接入指南新增 §0.2「开源分发」：制品清单与版本约束、版本固定方式、SHA-256 校验、`endpoint` 可达前提、接入方凭据约定

### Changed

- 接入指南协议约束增至九条，补「报错聚合依赖 `props.message`」
- README 补分析诊断七页签、回放元信息接口、分页与扫描窗口上限

### TODO

- 补 `LICENSE`
- SDK 暴露 `UB.version`，便于排障时核对端上版本

## [1.0.0] - 2026-11-13

一期首发：事件采集、DuckDB 存储、查询接口、看板与会话回放，读写两端鉴权打通。

### Added

- 采集 `sdk/ub.js`：自动采集（`page.view` / 点击 / 表单 / `perf.*` / `error.*`）+ `track()` + `identify()` + 声明式 `data-ub-event`；批量上报（默认 3s 冲刷、`maxBatch` 20）；断网写本地 `_ub_backlog`，下次启动补发（上限 200 条）
- 存储 DuckDB：明细 `uv_event`（`event_id` 主键幂等）、物化 `agg_event_day`、卡点表 `struggle_tag`，02:30 定时聚合与扫描
- 接口 FastAPI：`/v1/collect`、查询、留存、路径、分群、卡点、性能、用户细查、回放分片与播放、聚合重算、开发 SQL
- 会话回放：rrweb 1.1.3 录制 → 分片 gzip 落盘，库内 `replay_index` 只存索引；播放端按播放器方式缩放、列表虚拟滚动
- 看板 React + Vite：实时看板、分析诊断七页签（事件 / 留存 / 路径 / 人群与画像 / 卡点与报错 / 性能 / 用户细查）、会话回放、用户管理
- 鉴权：写接口 `X-API-Key`（`api_keys.json` 或 `UB_API_KEYS`，首次启动自动生成）；读接口支持平台账号（`ub_session` cookie，7 天）与上游 token 验签（`trusted_tokens.yml`，JWKS 轮换）；`auth.yml` 为总开关
- CORS 显式来源白名单（带 credentials），`UB_CORS_ORIGINS` 可调
- 文档：README（起步、登录与鉴权、接口、口径、运维、目录结构）、`docs/第三方接入指南.md`、鉴权流程图 `docs/auth-flow.svg`

### Known limitations

- DuckDB 单写入者，服务固定 `--workers 1`；横向扩容需切 ClickHouse（协议不变）
- `props` 默认只存不参与聚合，唯一例外是 `error.*` 的 `props.message`（报错聚合依赖它）
- `app_ids` 仅解析并透出，查询未按它做行级过滤
- 卡点扫描单次最多 8000 个会话；分页接口 `limit` ≤ 200
- 回放分片没有自动清理，需人工按留存期滚动删除
