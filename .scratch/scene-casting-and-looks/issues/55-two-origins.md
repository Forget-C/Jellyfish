# 55: 两类演员来源贯通选角与重制

**What to build:** 分别从候选建档和跨项目引入走到场次、旧套补图与新人重制，复核实收及重开。（S05b 用户故事 31、32、33、39、63、64、66、67、70、98、100）

**Blocked by:** 14, 35, 37

**Status:** ready-for-agent

**[演员命名补充](../../../docs/development/design/person-assets.md#演员资源命名)（N1～N12）**　按 [S05a.6 第 18.1 项](../../person-asset-integration-acceptance/issues/18-recast-copy.md)分别核对跨范围同名、乙内同源异名。候选建档与引入路径均排除误选。用演员、成员、文件及实收确认实际人选，改名不改变旧套与任务。

**验收边界**　从真实浏览器经公开 API、隔离后端、MySQL 和文件存储进入，生成使用实际 Worker 与本地受控图片提供方。核对预览、实收、目标和重开，不调用真实模型。

**规格对照**　B-06、E-03、E-05、H-04

- [x] 按 S05a.6 的公开步骤分别从候选建档、项目甲经库引入项目乙得到真实项目演员，标明同名副本及实际选择。
- [x] 两条路径各自进入场次选角、建立或复用工装、换人后补旧套并按新人重制，避免只凭项目详情认定已用到场次。
- [x] 逐路径核对补图与重制预览、受理、受控端收到的原件及顺序、逐图人选、目标套别与场次最终选择。
- [x] 从任务、场次和项目重开，原图与独立副本保持。缺少任一真实来源或中途未进入时逐项记录，不用直接上传代替。

## Comments

### 55 以两种来源在同一出镜换人、补图和重制

从 `ab0a9db4f` 建树，快进到 `046391d40`。沿用 12、14 的真实选人和 35、37 的实收核对。按 [S05a.6 的复建说明](../../person-asset-integration-acceptance/evidence/42.md) 区分档案、成员与文件。两条路径均在 home / young / return 固定工装正面，再把角色默认与方案演员都改为张晨。工装正面、左侧为合成上传并明确记江涛，演员分别来自候选和引入。未使用真实模型或真实媒体。

根目录 Node 24.22.1 分别运行 `node front/tests/planCast.mysql.mjs --source-remake`、`node front/tests/planLibraryCast.mysql.mjs --source-remake`。每轮使用独占回环 MySQL 8.0.39 空库 jellyfish_check_s05b_t55、Chrome、独立后端、实际 Worker、本地受控端和临时文件。设置 CANVAS_TEST_PYTHON、PYTHONDONTWRITEBYTECODE=1、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=120000、CAST_PORT（32255 或 32455）和每轮独立 JELLYFISH_BROWSER_OUTPUT。证据根目录 `/private/tmp/jellyfish-s05b-evidence/55`，每轮保留 receipt.log.gz、backend.log.gz、events.jsonl.gz、verified.txt 和截图。临时观察代码记录受控端与浏览器事件。

- run_9J4l3u 衍生后断言误取无文件的档案占位，改找真实成员。run_1DUcsL 和 run_xDa5Ku 原套试做时误把旧记录成功提示当成本次完成，改按本次任务编号等待。run_Q9vbdJ 五项实收已核对，窄屏项目页需先进入图片页，复跑改在桌面重开项目。
- 候选 run_Mhz16r。任务 8f5c2a10 选图 0de33da2，方案 cc2a6775 修订 4 选江涛 a5ddef2e，排除同名 8091f8dc，修订 6 换张晨 e97bd45a。工装 9ce49587 任务 b9b9f5ee 仅收 0de33da2，追加 916ea8ef。新版 1288bc9d 任务 6f1911ae 仅收 b5157381。原套试做 0fbf2853 依次收 b5157381、f27d10e1，旧正面 f27d10e1 仍被选用。受控图片共 6 次，含候选 1 次。
- 引入 run_B7qyEU。甲 f2ac4872 的江涛 524246a4 入库 3018aca4，乙 40f81db1 排除同名 f650d42e，方案 5110f22e 修订 4 另建并选 bd7e91eb，修订 5 改选仅导入的 13ec8cd5。甲、库、乙两份档案成员 2、3、6、7，四份独立文件下载与原件一致。修订 7 换张晨 6ffbbaae。工装 8a9471cb 任务 c41c581b 仅收乙档案照 8d161ed6，追加 e90422e9。新版 fe8df55d 任务 f3d14179 仅收 8f3acf15。原套试做 4f3b86b7 依次收 8f3acf15、3ca605b5，旧正面 3ca605b5 仍被选用。受控图片共 5 次。
- 两轮各三次补图（单人、多人明确江涛源图、未知明确留空）、衍生及原套试做。10/10 核对预览编号、受理、任务目标、提示词、实收原件字节与顺序、发布成员和逐图人选。重制以张晨为身份，主动带入的第二张只供造型。重开场次仍选原图，其他套及原成员未改。项目重开工装与新版，从生成记录打开原任务 6/6，对照编号、提示词及归档文件，档案和方案独立重读未变。相关脚本 ESLint 0 错误、16 条日志警告，git diff --check 通过。未验真实质量、下游消费或全部布局。
