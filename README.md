# 用户行为分析平台 · 一期

单机形态：采集、存储、查询跑在一个进程里，DuckDB 作为嵌入式列存，不额外起数据库。口径（活跃、漏斗顺序、留存同期群）全部收敛在服务层，前端不重复计算。

三部分可独立发布：后端 `server/`（FastAPI + DuckDB）、前端 `web/`（React + Vite）、采集 SDK `sdk/`。第三方接入的完整步骤见 `docs/第三方接入指南.md`。

> 全文顺序是「拿到代码 → 跑起来 → 登进去 → 接口与口径 → 运维约定」。**只想把自有系统接进来**（埋点、回放、token 验签）直接跳到 `docs/第三方接入指南.md`，那边从协议字段讲到自检清单，不看这份也能接完。

## 拿到代码

```powershell
git clone https://gitee.com/pengkang_workspace/user-behavior-platform.git
cd user-behavior-platform
```

仓库是单仓结构，`server/`、`web/`、`sdk/` 都在根下；`data`（含本地库与 `ub_user` 账号表）、`.venv`、`node_modules`、`dist` 已经在 `.gitignore` 里，clone 下来是干净的源码。接着按下面的「快速开始」装环境、起服务。

> 如果要拆成三个仓，把三个仓 clone 到同一父目录并分别命名为 `server` / `web` / `sdk` 即可，下文路径不用改；两个 `run-*.ps1` 属于工作区脚本，拆仓后要么手动执行第 2 段的 python 命令，要么自己复一份脚本。

## 快速开始

### 环境与端口

| 依赖 | 要求 | 实测 |
|---|---|---|
| Python | 3.10+ | 3.13.16 |
| Node.js | 18+（Vite 5 要求） | 22.23.2 |

端口：8100（API）、5173（Vite）、4173（产物预览）、8080（采集演示页），都要空闲。

### 起后端（8100）

```powershell
.\run-local.ps1
```

纯 python 方式：

```powershell
cd server
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe run.py      # 等价 uvicorn app.main:app --port 8100 --reload
```

- 首次启动自动建库建表（`server\data\dev.duckdb`），空库 `events: 0` 正常。同时会生成写接口密钥和 admin 账号，密码都打印在启动日志里。
- 换端口：`.\run-local.ps1 -Port 8123` 或 `$env:UB_PORT=8123`。
- 不要 `python app\main.py`（相对导入会报错），也不要从别的目录启动（`run.py` 已自己 `cd` 到 `server\`）。

### 灌演示数据

```powershell
curl.exe -X POST "http://127.0.0.1:8100/v1/dev/seed?days=7&users=3000" -H "X-API-Key: $env:UB_API_KEY"
```

7 天 / 3000 用户约 4.2 万事件、1.1 万会话。PowerShell 里 `curl` 是别名，必须写 `curl.exe`。

### 起前端（5173）

```powershell
cd web; npm install; npm run dev        # 首次装依赖
```

打开 `http://127.0.0.1:5173/live`。API 没起也没关系，页面会提示未连接。

### 起采集演示页（可选，8080）

```powershell
python sdk/serve.py           # 静态服务，默认 8080；起之前会先探端口
```

打开 `http://127.0.0.1:8080/demo.html` 即可，**不用填任何东西**——页面顶部写死了本地开发的默认地址（`http://127.0.0.1:8100`）和默认接入密钥（`demo.html` 开头的 `DEFAULT_ENDPOINT` / `DEFAULT_KEY`），打开就能上报。想换的话在「采集控制台」里改完点「应用」即可，改过的值会存在 `localStorage` 里优先于默认值；也可以地址加 `?key=ubk_...` 临时覆盖。

> **这只是本地环境的便利做法**：`sdk/demo.html` 里那个密钥是给本机造数据用的，值来自 `server/data/api_keys.json`。部署到服务器时，把 `DEFAULT_ENDPOINT` 换成线上地址、`DEFAULT_KEY` 换成访问方自己的密钥，并且**不要把线上密钥提交进仓库**（线上用 `UB_API_KEYS` 环境变量下发更合适）。

控制台还能改上报地址和 App-Id、identify 用户、发自定义事件、批量造数；右侧「上报回执」逐批显示 `/v1/collect` 的状态码、条数与耗时，401 还是服务挂了当场能分清。点几下就能在看板和回放里看到数据。

### 局域网访问（手机 / 别的电脑）

`web/vite.config.js` 里是 `host: true`（等价 `0.0.0.0`）。启动后控制台会列出多条地址，**挑和你手机同网段的那条**（一般 `192.168.x.x:5173`）；`172.x`、`192.168.230.x` 是 WSL / VMware 的虚拟网卡，换台设备连不上。首次启动 Windows 要允许防火墙的"专用网络"。写 `host: '*'` 会报 `getaddrinfo ENOTFOUND`，`dev` 脚本也别再带 `--host`，命令行参数会顶掉配置。

- 换 IP **不用改后端 CORS**：`/v1`、`/health` 由 Vite 代理给 8100，前端只发同源。
- 例外：8080 的 demo 页、8100 直连都不走代理，要另外加 `UB_CORS_ORIGINS` / 改 `UB_HOST`。
- 主机名和登录时不一致（如 `127.0.0.1:5173` 登录、`192.168.31.5:8080` 打开 demo）只影响「实时读数」，那两块显示 `—` 并提示 401；**上报照常 200、数据照常入库**。
- 安全：这么开等于把看板放给整个局域网，而登录页还预填 `admin/123456`，只在可信网络里用。

### 一键起

```powershell
.\run-web.ps1          # API + Vite，缺哪个起哪个
.\run-web.ps1 -Open    # 顺便打开实时看板
```

### 页面

| 页面 | 地址 |
|---|---|
| 登录页 | http://127.0.0.1:5173/ （未登录访问任何页面都会落到这里） |
| 实时看板 | http://127.0.0.1:5173/live |
| 分析诊断 | http://127.0.0.1:5173/insight（页签 `?tab=events\|retention\|paths\|segments\|struggle\|perf\|users`） |
| 会话回放 | http://127.0.0.1:5173/replay（`?session=<sid>` 直接打开某段录制） |
| 接口文档 | http://127.0.0.1:8100/docs |

> 分析诊断的七个页签：**事件分析**（趋势 + 分组明细）、**留存**（同期群热力表）、**行为路径**（桑基图 + 关键流转）、**人群与画像**（实时分档 + 可复用分群）、**卡点与报错**（规则汇总、报错聚合、卡点明细）、**性能监控**（慢会话与转化、问题页面排行）、**用户细查**（`?uid=<uid>` 直达某人：属性卡、所属分群、会话时间线、会话记录、跳回放）。

### 起不来时先看这几条

| 现象 | 原因与处理 |
|---|---|
| `duckdb.IOException: ... 另一个程序正在使用此文件` | DuckDB 单写入者，已有进程占着库。`Get-NetTCPConnection -LocalPort 8100 \| % { Stop-Process -Id $_.OwningProcess -Force }` |
| `uvicorn` 报端口被占用 | 8100 被占，换 `-Port 8123`，或按上一条查出占用者 |
| PowerShell 拒绝执行 `run-*.ps1` | 执行策略拦的：`powershell -ExecutionPolicy Bypass -File .\run-local.ps1` |
| 看板全 0 | 空库还没灌数，跑一次 `seed` |
| 刷新 `/live` 404 | 部署时缺 SPA 回退：nginx 用 `try_files $uri /index.html;`，`npm run preview` 自带 |
| 改 `tailwind.config.js` 后样式报 `class does not exist` | 重启 Vite |

## 登录与鉴权

三套凭证各管一段，谁没配都不影响另一边：

![登录与鉴权流程](docs/auth-flow.svg)

凭证归属：`X-API-Key` 和 `ub_session` 由**本平台**发放，`Bearer` 由**对方系统**签发、本平台只验签（校验签名、`iss`、`aud`、`exp`，算法钉死在配置里，不读 token 头）。三者互不替代，缺哪条只影响对应的那类调用。

| 用途 | 凭证 | 配置位置 |
|---|---|---|
| 上报事件、上传回放分片 | `X-API-Key`（可选 `X-App-Id`） | `server/data/api_keys.json` 或 `UB_API_KEYS` |
| 程序调用读接口 | `Authorization: Bearer <token>` | `server/config/trusted_tokens.yml` |
| 人打开看板 | `ub_session` cookie | 平台账号，DuckDB `ub_user` 表（看板「用户管理」页维护） |
| 总开关 | — | `server/config/auth.yml` |

### 三个开关

`server/config/auth.yml`，按文件 mtime 热加载，**保存即生效**；文件缺失或解析失败按「全开」处理。

```yaml
enabled: true     # 总闸：false 时读写全部不校验，仅本地演示用
ingest: true      # 写接口是否要 X-API-Key
read: true        # 读接口是否要身份（token 或登录态）
```

| 配置 | 效果 |
|---|---|
| `enabled: false` | 所有接口不校验，写接口不认 key、读接口不要登录 |
| `enabled: true` + `ingest: false` | 只放开设写接口，落库 `app_id` 记 `anonymous` |
| `enabled: true` + `read: false` | 只放开读接口（配了签发方也不校验） |
| 全 `true`（默认） | 写要 key，读要身份；签发方和账号都为空时才开放 |

### 写接口（`X-API-Key`）

`/v1/collect`、`/v1/replay/{sid}/chunk`、`/v1/dev/*`、`/v1/agg/rebuild` 都要带：

```bash
curl -X POST http://127.0.0.1:8100/v1/collect \
  -H "Content-Type: application/json" \
  -H "X-API-Key: ubk_xxx" \
  -H "X-App-Id: shop" \
  -d '{"events":[...]}'
```

- 缺失 → 401（带 `WWW-Authenticate: ApiKey`），不匹配 → 403；比对用 `compare_digest`。
- 密钥来源：`UB_API_KEYS="key1:app1,key2:app2"`（改完重启），或首次启动自动生成 `ubk_...` 写入 `data/api_keys.json`（删文件重启即轮换）。
- `X-App-Id` 落 `uv_event.app_id` / `replay_index.app_id`，缺省用密钥映射名。老库升级不用手工改表，启动时 `store._ensure_columns` 自动补列。
- 密钥等于写权限，别放进前端仓库；浏览器端建议由自己的后端代理上报。

### 读接口：第三方 token（可选）

配置驱动地信任你已有系统签发的 token，用户不用在平台再登录一次。`server/config/trusted_tokens.yml`：

```yaml
issuers:
  - name: workorder
    algorithms: [HS256]              # 算法白名单，不从 token 头取
    secret_env: UB_WO_JWT_SECRET     # 或 secret_file / jwks_url / public_key_pem
    issuer: workorder
    audience: userbehavior
    user_claim: employeeNo
    app_ids: [workorder]
    leeway: 30
```

规则：`exp` 默认必需、`iss`/`aud` 强校验、`none` 一律拒绝、JWKS 缓存 5 分钟。自检：

```bash
curl "http://127.0.0.1:8100/v1/auth/whoami" -H "Authorization: Bearer <token>"
```

`whoami` 不带凭证也能看开关状态（`switches` 里含 `accounts`、`issuers` 数量）。完整字段说明与示例见接入指南 §2.6。

### 读接口：平台账号与登录页

看板自带登录页，用平台账号，不依赖第三方 token：

- 账号存 DuckDB 的 `ub_user` 表（只存 `pbkdf2_sha256` 哈希，明文不落库）。首次启动表里没有可用账号时自动生成 `admin`，随机密码打印在启动日志；重复启动是幂等的（`INSERT ... ON CONFLICT DO NOTHING`），不会重复插入、也不会覆盖已有口令。老的 `config/users.yml` 会在首次启动时一次性导入并改名为 `users.yml.migrated`。
- 看板顶栏多一个「用户管理」页（仅 `role=admin` 可见）：列表、新增、改姓名/角色、重设口令、启停、删除；后端禁止停用/降级/删除最后一个可用管理员。
- 登录成功种 `ub_session` cookie：`HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`，剩余不足 3 天自动续期。前端不存 token，`api.js` 统一 `credentials:'include'`，进门先打 `/v1/auth/me`：200 进看板、401 显示登录页、`{"auth":"disabled"}` 直接放行。顶栏显示用户名与「退出」。

```bash
cd server
.venv/Scripts/python.exe -m app.accounts add --username admin --password "新口令" --name 管理员   # 改密码 / 补管理员（需先停服务）
.venv/Scripts/python.exe -m app.accounts list
.venv/Scripts/python.exe -m app.accounts remove --username zhangsan
```

> 命令行写的是同一个 DuckDB，而 DuckDB 只允许一个写入者：**服务在跑时 CLI 连不上库**，增改账号请用看板的「用户管理」页，或先停服务再跑命令。

- 登录失败同账号 10 分钟 5 次 → 429（带 `Retry-After`）。
- 跨源带 cookie 需要显式来源白名单（`UB_CORS_ORIGINS`，默认 `127.0.0.1/localhost` 的 5173、5174、8080，另加 `null` 方便双击打开 `sdk/demo.html` 调试采集）。页面与 API 要用同一个主机名，`localhost` 与 `127.0.0.1` 在浏览器眼里是两个站，混用会一直停在登录页。
- HTTPS 部署设 `UB_COOKIE_SECURE=1`；删 `data/session_secret` 可一次性踢掉所有会话。

### 鉴权运维

| 要做的事 | 去哪改 | 生效方式 |
|---|---|---|
| 换写接口密钥 | `data/api_keys.json`（删掉重启即轮换）或 `UB_API_KEYS` | 重启 |
| 加/改读接口签发方 | `server/config/trusted_tokens.yml` | 保存即生效 |
| 加/改账号、改密码 | 看板「用户管理」页（admin），或 `python -m app.accounts add`（先停服务） | 立即生效 |
| 踢掉所有登录会话 | 删 `data/session_secret` 或换 `UB_SESSION_SECRET` | 下一次请求即失效 |
| 前端来源不在白名单 | `UB_CORS_ORIGINS` | 重启 |
| 临时关掉鉴权 | `server/config/auth.yml` 的 `enabled: false` | 保存即生效，启动日志告警 |
| 查当前状态 | `curl /v1/auth/whoami`、`/v1/auth/me` | 返回开关与解析出的身份 |

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 存活与事件总数（永远开放） |
| POST | `/v1/auth/login`、`/v1/auth/logout` | 平台账号登录 / 退出（下发、清除 cookie） |
| GET | `/v1/auth/me` | 当前登录态；`auth: disabled` 表示读接口开放 |
| GET | `/v1/auth/whoami` | 开关状态 + 解析出的身份（token 或登录态） |
| GET | `/v1/accounts` | 平台账号列表（仅 admin；不含口令哈希） |
| POST | `/v1/accounts` | 新增账号（仅 admin） |
| PATCH | `/v1/accounts/{username}` | 改姓名/角色/启停/口令（仅 admin，最后一个管理员受保护） |
| DELETE | `/v1/accounts/{username}` | 删除账号（仅 admin，同上保护） |
| POST | `/v1/collect` | 批量上报，单批上限 5000，`event_id` 幂等（需 key） |
| GET | `/v1/events/overview?days=7` | 总量、用户、会话、Top 事件 |
| GET | `/v1/events/trend?days=7&event_name=item.view` | 按天趋势，单事件过滤 |
| GET | `/v1/events/query?days=7&event_name=&group_by=channel&granularity=day&limit=12` | 事件分析：趋势 + 分组明细；`group_by` 限 channel / platform / page_id / app_version / event_name / session_id，`granularity` 为 day 或 hour（小时粒度最多 14 天） |
| GET | `/v1/events/recent?limit=10` | 实时事件流，按落库时间倒序，供看板轮询 |
| GET | `/v1/funnel?steps=a,b,c&days=7&group_by=channel` | 按用户首次触达时间严格递增的漏斗；带 `group_by` 时额外返回各渠道（channel / platform / app_version）的同口径结果 |
| GET | `/v1/retention?days=14` | 同期群 D1/D3/D7/D14 |
| GET | `/v1/sessions/recent?days=7&limit=20` | 最近会话，供回放列表 |
| GET | `/v1/sessions/{id}/timeline` | 会话内事件时间轴 |
| GET | `/v1/paths?days=7` | 相邻事件流转、前 3 步路径、入口分布（前端据此画桑基图，成环边在前端剔除） |
| GET | `/v1/segments?days=7` | 高/中/低频实时分档、端与渠道分布（不是可复用分群） |
| GET | `/v1/segments/list?days=7` | 可复用分群列表 + 当前规模；顺手补今天的规模快照 |
| POST | `/v1/segments` | 新建分群（body：`{name, rule}`，规则模板见下） |
| DELETE | `/v1/segments/{sid}` | 删除分群定义（不动原始事件） |
| GET | `/v1/segments/{sid}/members?limit=20` | 分群成员明细（事件量降序） |
| GET | `/v1/segments/{sid}/trend?days=7` | 分群规模趋势，优先读快照、缺的日期现算并补写 |
| GET | `/v1/users/{uid}?days=30` | 用户细查：属性、所属分群、最近一次会话时间线（含卡点标记）、会话记录、最近事件 |
| GET | `/v1/perf/summary?days=7` | `perf.*` 的 P50/P75/P95 与每日 P95 |
| GET | `/v1/perf/slow-vs-conversion?days=7&fast_ms=1000&slow_ms=2500` | 按会话首屏耗时分快/中/慢三组，各组会话数、成交会话数、转化率 |
| GET | `/v1/perf/pages?days=7&threshold=2500` | 问题页面排行：超阈值会话占比、均值、P95 |
| GET | `/v1/errors?days=7` | 报错分布与错误率（按事件 × 页面） |
| GET | `/v1/errors/groups?days=7&limit=12` | 报错聚合：按错误信息去重，返回次数、会话占比、命中页面数 |
| POST | `/v1/struggle/scan?days=7` | 卡点规则扫描（5 类规则） |
| GET | `/v1/struggle/summary?days=7` | 卡点汇总：命中率与 Top 目标 |
| GET | `/v1/struggle/tags?days=7&tag_type=&limit=30&offset=0` | 卡点明细清单（session×规则×目标），支持分页 |
| POST | `/v1/replay/{sid}/chunk` | 回放分片上传（落盘 gz，库只记索引；需 key） |
| GET | `/v1/replay/list?days=30` | 有回放的会话列表 |
| GET | `/v1/replay/{sid}` | 单个会话的回放元信息（分片数、时长、帧数） |
| GET | `/v1/replay/{sid}/events` | 取全部分片拼成 rrweb 事件流 |
| GET | `/v1/agg/day?days=7` | 读物化聚合表 `agg_event_day` |
| POST | `/v1/agg/rebuild?days=30` | 手动重算聚合（需 key） |
| GET | `/v1/dict/events` | 事件字典（临时出口） |
| POST | `/v1/dev/seed?days=7&users=3000` | 造演示数据（需 key + 管理口开关） |
| POST | `/v1/dev/sql` | 临时 SQL，排查用（需 key） |

所有 GET 查询接口的鉴权见上一节；没有身份时返回 401。

## 数据与口径

- **活跃**：按 `user_id` 去重，缺省取匿名设备号（`device_id`）。
- **会话**：`session_id` 去重，30 分钟静默切分。
- **漏斗**：按用户首次触达严格递增顺序判定，不看中间穿插。
- **分渠道漏斗**：每个渠道各自跑一遍同一口径；同一用户跨渠道时会在多个组里各算一次，所以各组入口之和可能大于整体入口。
- **事件分组**：`group_by` 只接受白名单列（channel / platform / page_id / app_version / event_name / session_id），空值统一归为「未标注」。
- **可复用分群**：定义存 `uv_segment.rule_json`，只允许四种模板 —— `cart_no_pay`（近 N 天做过 A 且没做 B）、`high_freq`（事件数 ≥ N）、`repeat_visit`（会话数 ≥ N）、`event_only`（某事件 ≥ N 次）。成员不物化，每次查询现算；规模按天写 `uv_segment_snapshot`，趋势图优先用快照。
- **慢会话与转化**：先按会话取 `perf.page.load` 的最大值为首屏耗时，再分快（<`fast_ms`）/ 中 / 慢（≥`slow_ms`）三组，转化 = 该组会话里出现过 `order.submit` 或 `pay.success`；分母是各组自己的会话数，所以三组可比。
- **问题页面**：同一套首屏耗时按 `page_id` 聚合，`over_rate` = 超阈值会话 / 该页会话，排序按 `over_rate` 降序。
- **桑基图**：数据源是 `/v1/paths` 的相邻事件对；行为流里 A→B 与 B→A 常同时存在，前端按次数从高到低贪心保留边、丢掉会让图成环的边，否则 ECharts 的 sankey 直接报 `cycle`。
- **卡点明细**：`struggle_tag` 一条记录 = 一天 × 一个会话 × 一条规则 × 一个目标，`hits` 是该规则在这个会话里的命中次数；清单按命中次数倒序，可按 `tag_type` 过滤。
- **报错聚合**：错误信息取 `props.message`（兼容 `msg` / `reason`）。SDK 的 `error.js` / `error.promise` 默认就带 `message`（截断 200 字），所以真实接入的数据能按文案聚合；`seed` 造的历史数据只有 `{"value":0,"code":500}`，只能退化成 `error.http500 · code 500` 这一类。占比分母是窗口内全部会话，不是错误总数。
- **留存**：按首次活跃日分群，出 D1/D3/D7/D14。
- **口径唯一**：以上只在 `routers/query.py` 算，前端不重算。

定时任务：启动后守护线程等 02:30，跑 `rebuild_agg(3)` 与 `struggle.scan(3)`；首次启动若 `agg_event_day` 为空会补 30 天。没有引入 APScheduler——单机单进程一个线程足够。

卡点规则（只扫事件流，不靠客户端上报主观标记）：

| 规则 | 判定 |
|---|---|
| 反复点击 | 同一元素 60 秒内被点 ≥3 次 |
| 死点击 | 会话最后一个事件是点击 |
| 校验重试 | 报错之后又回到同一页面 |
| 报错 | 会话内含 `error.*` |
| 停留过长 | 同一页面相邻事件间隔 > 180 秒 |

## 会话回放

分片是 rrweb 事件 JSON，gzip 后落 `REPLAY_DIR/<session>/<chunk>.json.gz`，库里 `replay_index` 只记位置与大小。播放器用 rrweb `2.0.0-alpha.13`（2.x 走 iframe 渲染，1.1.3 在新版浏览器铺不开 DOM），按录制窗口尺寸等比缩放，支持播放/暂停/1×2×4×。录制端 SDK 仍用 1.1.3，两边事件格式兼容。

- 「导出」把当前这段录制拼成 `{session_id, exported_at, started_at, frame_count, events}` 的 JSON 直接下到本地，离线可用 rrweb-player 或编辑器回放，不经过服务端。
- 支持 `?session=<sid>` 直接定位：用户细查的「打开回放」、卡点明细里点会话、分群成员跳转都用这个入口。

## Web SDK

```html
<script src="/ub.js"></script>
<script>
UB.init({ endpoint: 'http://127.0.0.1:8100', appVersion: '1.0.0', apiKey: 'ubk_xxx', appId: 'shop', debug: true });
UB.identify('u_1001');
UB.track('cart.add', { sku: 'SKU-1001', price: 199 });
</script>
<button data-ub-event="cart.add" data-ub-props='{"sku":"SKU-1001"}'>加入购物车</button>
```

- `apiKey` 对应 `X-API-Key`，必填；`appId` 对应 `X-App-Id`。配了 key 后不再走 `sendBeacon`（带不了自定义头），改 `fetch(keepalive)`，失败留本地队列重试。
- 自动采集 `page.view`、`element.click`（含 `element_id` 与文本），`data-ub-event` 可覆盖事件名与属性；3 秒 / 20 条批量上报。
- 另采 `perf.page.load / dom / ttfb / long_task`（`props.value` 毫秒）与 `error.js` / `error.promise`。
- 回放：`UB.init({replay:true})` 且页面已载入 rrweb 才录，10 秒一段；`maskAllInputs` 默认开。

完整参数表与 SPA、服务端接入示例见接入指南 §3–§5。

## 容器形态（可选）

```bash
docker compose up -d --build
curl http://localhost:8000/health
```

容器监听 8000，本地脚本监听 8100，**两份独立数据**（容器用命名卷 `ub-data`，本地用 `server\data\dev.duckdb`），排查时别混看。数据卷不要挂 Windows 目录——目录挂载会让 DuckDB 写入慢一个数量级。

## 目录与拆仓

```
userbehavior/
├─ README.md               本文档：启动、登录与鉴权、接口、口径、运维、目录
├─ CHANGELOG.md            版本与不兼容变更，接入前按版本消费
├─ docs/                   第三方接入指南.md + 鉴权流程图 auth-flow.svg
├─ run-local.ps1           起 API（8100）
├─ run-web.ps1             起 API + Vite
├─ docker-compose.yml      容器编排（api + 可选 sql 工具）
│
├─ server/                 ← 可独立成仓 userbehavior-api
│  ├─ app/
│  │  ├─ main.py           入口、健康检查、whoami、CORS
│  │  ├─ config.py         YAML 与环境变量加载，路径锚定 server/
│  │  ├─ auth.py           写接口 X-API-Key
│  │  ├─ token_auth.py     读接口：第三方 JWT 或会话 cookie
│  │  ├─ accounts.py       平台账号（pbkdf2）+ 命令行
│  │  ├─ session_auth.py   会话 cookie 签发与续期
│  │  ├─ store.py          DuckDB 连接、写锁、批量写、补列
│  │  ├─ jobs.py           02:30 聚合与卡点扫描
│  │  ├─ schema.sql        表结构
│  │  ├─ seed.py / query_cli.py
│  │  └─ routers/          auth / users / collect / query / insight / segments / struggle / replay / dev
│  ├─ config/              auth.yml、trusted_tokens.yml(+example)（账号不在这里，在库里的 ub_user 表）
│  ├─ data/                本地库、回放分片、密钥与会话签名（忽略）
│  ├─ Dockerfile、requirements.txt、run.py、.gitignore
│
├─ web/                    ← 可独立成仓 userbehavior-web
│  ├─ src/App.jsx          顶栏 + 登录门禁 + history 路由
│  ├─ src/api.js           地址探测、credentials、登录接口
│  ├─ src/ui.jsx           自研组件
│  ├─ src/pages/           Login / Live / Insight / Replay
│  ├─ src/index.css、tailwind.config.js、vite.config.js
│  └─ preview/             页面截图
│
├─ sdk/                    ub.js + demo.html + serve.py（建议独立成仓）
│
└─ 设计资料（存档，不参与构建、不参与拆仓）
   ├─ 用户行为分析平台建设方案.docx   一期建设方案
   ├─ 原型/               单文件设计稿
   └─ screen/             设计原型 HTML（两版）
```

**拆成三个仓**时，各仓自己 `git init`，把上表对应目录内容挪进去：`server/`→`userbehavior-api`、`web/`→`userbehavior-web`、`sdk/`→`userbehavior-sdk`。clone 到同一父目录并沿用原名即可，路径都对得上；两个 `run-*.ps1` 属于工作区编排，拆走后用手动 python 命令或自己复一份脚本。

必须忽略的：

```
server/.gitignore   data/  .venv/  __pycache__/  *.pyc  logs/  config/users.yml*
web/.gitignore      node_modules/  dist/  .env.local  *.local
```

约定：

| 项 | 约定 |
|---|---|
| 端口 | API 8100（容器 8000）、Vite 5173、产物预览 4173、演示页 8080 |
| 库文件 | 本地 `server/data/dev.duckdb`；容器 `/data/userbehavior.duckdb` |
| 回放分片 | `server/data/replay/<session>/NNNNN.json.gz` |
| 配置来源 | `server/config/*.yml`（热加载）+ `UB_*` 环境变量；明文密钥只走环境变量或 `data/api_keys.json` |
| 路径基准 | 服务端靠 `Path(__file__)` 锚定 `server/`，不依赖启动目录 |
| 事件命名 | 三段式 `对象.动作`（`cart.add`） |
| 口径唯一 | 只在服务层算，前端不重算 |

拆仓是渐进动作，做到哪步都不影响运行：把设计资料（`原型/`、`screen/`、docx）整体挪到一个归档目录 → 脚本与 compose 归拢 → 各自补 README 与 `tests/` → 最后才真正分仓。当前按单仓维护即可。

## 必须守住的七条

1. **单写入者**：DuckDB 同一时刻只允许一个进程写，`uvicorn` 固定 `--workers 1`；第二个进程会报 `Conflicting lock is held`。要横向扩就换 ClickHouse，不是加 worker。
2. **必须批量写，别用参数绑定**：`executemany` 在 DuckDB 里逐条执行（慢二十倍）；多值 `INSERT` 用 `?` 绑定时瓶颈在客户端逐参数绑定（实测 37 行/秒）。`store.insert_rows` 把值渲染成 SQL 字面量（单引号双写转义、剔 NUL），整批一个事务，约 8000 行/秒。
3. **控制体积**：热库留 90 天，到期导出 Parquet；数据卷别放共享盘，DuckDB 的锁在 NFS/SMB 上不可靠。
4. **口径只在一处**：漏斗、留存、活跃的判定只改 `routers/query.py`。
5. **时间基准统一用本地无时区时间**：SDK 发 UTC（带 `Z`），服务端换算成本地再落库；混用会静默丢批（本地时间被判超前 8 小时）。
6. **系统事件不进行为分析**：`perf.*` 每个会话都有，混进路径/漏斗会让第二步永远是 `perf.page.load`，路径与卡点规则里按 `event_name NOT LIKE 'perf.%'` 过滤；`error.*` 保留。
7. **凭证与账号不进仓库**：`config/` 只放引用（`secret_env`、`jwks_url`）与示例；`data/`（含 `ub_user` 账号表、`api_keys.json`、`session_secret`）整个目录都在 `.gitignore` 里。代价是**账号随库走**：备份/拷贝 `dev.duckdb` 会把口令哈希一起带走，库副本要按敏感数据处理；删 `session_secret` 等于全员下线。

## 已知限制

- **读接口的 `app_ids` 只声明不强制**：token 验过后身份里能看到 `app_ids`，但查询 SQL 还没按它过滤，一个 token 仍能查全部来源。要做成数据范围，需给每个查询加 `app_id IN (...)`。
- **`/v1/dev/sql` 是任意 SQL**：生产必须把 `UB_ADMIN_ENABLED` 置 `0`。
- **卡点扫描有窗口上限**：`struggle.scan` 一次最多扫 8000 个会话，超出部分不参与规则判定；`POST /v1/struggle/scan` 可按更小窗口分段跑。
- **分页接口都有上限**：分群成员 `limit` ≤ 200，卡点明细 `limit` ≤ 200、`summary` 的 Top 数 ≤ 50；要看全量得自己分页取或走导出。
- **报错聚合依赖 `props.message`**：SDK 会自动带 message，但历史数据（含 `seed` 造的）只有 `{"value":0,"code":500}`，只能退化成「事件名 · code」，聚合不出文案。
- **桑基图会丢环**：A→B 与 B→A 同时存在时，按次数贪心保留边、丢掉成环的那条，所以图上带宽之和小于真实流转量；要看完整数字用「关键流转」表。
- **回放分片没有自动清理**，需人工盯盘或按 90 天滚动删。
- **个人信息**：回放属于个人信息采集，上线前确认脱敏范围（输入框已默认遮罩）与留存周期。

## 下一步

- 小程序 / 服务端 SDK
- 埋点管理后台（事件字典、校验规则、版本对比），目前只有 `/v1/dict/events`
- 分群规则扩展（现在四种模板，欠「按属性筛」「多条件与或」）与分群导出
- 按 `app_id` 收敛查询范围，把「声明」变成真正的数据隔离
