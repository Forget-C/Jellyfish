# 48: 普通审看与验收准备

**What to build:** 助手给审看意见并整理可编辑要求，要求生成并验收时先展示产物、等待另行决定。（S11 用户故事 71、75、76）

**Blocked by:** 16, 43

**Status:** ready-for-agent

**规格对照**　G-01

**验收边界**　真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker。核对同次运行的预期、实际材料、收件及业务重读，助手推理、制作与验收分别计数。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 普通审看只返回实际观察到的证据、意见和局限，未观察的时点不下结论，不新建正式验收报告。
- [x] 助手按授权整理验收要求，允许用户在验收卡删除和改写，未决定的建议不自动成为要求。
- [x] 明确要求「生成并验收」时先呈现真实结果、材料范围与预计调用，确认前正式验收实收为零。

## Comments

从 c9b2f1ea9 核实第 16 票实际素材与 Skill 收件、第 43 票单卡提交和原运行查回。沿用 G-01 的浏览器、公开 API、私有文件、本机受控提供方和隔离 MySQL，生成运行走实际 Worker。按既有数量规则，只补明示数量的「生成一版并验收」及「并正式验收」结尾。无数量不代定版本，正式验收仍须另行确认。

首轮前端副本的相对依赖链接失效，修正隔离副本。画布 8b9f72d5e99754a6b55e24e2b001c174 等待计划超时，无生成授权行。补解析后 bc92ac3ad5b45285811517af84680ea4 已提交但审看 waiting，测试服务原来只调 tick，本旅程改走 Worker.run。babe0fdc82ff55e1815a70b30f23804b 原断言误按一项要求估计 1 次，重读实际计划另含两份参考观察，改查三项明细。并发复验一次空库同名，创建失败即停，改独立后缀重跑。

ef72fb2b7 复验，后两条另补收件计数。使用 Docker mysql:8.0.39 回环 27408，每条单独新建 jellyfish_check_s10b74_s11i48_ 加唯一后缀的空库，独立 TMPDIR 和 JELLYFISH_BROWSER_OUTPUT。第一条指定 CANVAS_BROWSER_DATABASE_URL 和 CANVAS_TEST_PYTHON，另两条指定 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON、PLAYWRIGHT_CHANNEL=chrome。仅合成素材。

- `node front/tests/threeEntryReceipts.browser.mjs --prepare-check` 通过。画布 3c71ebf2ee055f30a5910b0c6e16e305，助手推理 2 次，原卡、生成控制、助手各独立制作一次。重放不增加实收。运行 3b581edbb31e4d80a079070756df49e9、任务 2c0bce7332d74039a1daaa4fbf630290、视频 205459fcdddc578a8454c95dc2faabb2。核对实收正文、两份图片、参数、下载原件、重开运行、会话与 MySQL。计划列出背影转身、blue、red、qwen3-vl-plus，预计 3 次，确认前验收实收和报告均 0。
- `CANVAS_ASSISTANT_PREPARE_ONLY=1 CANVAS_ASSISTANT_TEST_API_PORT=18448 CANVAS_ASSISTANT_TEST_WEB_PORT=19448 node front/tests/canvasAssistant.browser.mjs` 通过。de73c2acbcc54e3c82363dd1dd3e35e3，助手 13 次，核对拒绝、部分采用、修订、过时冲突，在验收卡删除原条目、改写已采用建议并重读，未采纳构图未写入。
- `node front/tests/canvasAssistantMedia.browser.mjs` 通过。271521601e90471da1464e57b653798d，普通审看推理 3 次，核对实际视频、声画重合限制、成片审看 Skill 和界面意见。合成片长 3 秒，第 5 秒明确无法判断。后两库均无制作、无验收报告，未发起正式任务。受控答复仅验证此次证据链，未验证真实模型质量。

无 uv，用项目虚拟环境解释器执行 `python -m pytest -q tests/test_canvas_assistant_checks_api.py tests/test_canvas_assistant_generation_api.py`，77 通过，1 项缺 MySQL 跳过。独立空库设置 JELLYFISH_TEST_MYSQL_URL，`python -m tests.isolated_mysql migrate` 后 `python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_generation_api.py -k mysql` 补验 1 通过。Pylint app 10.00/10、pnpm --dir front run typecheck、git diff --check 通过。保留 Vite CSS 嵌套、动态导入及 Node 弃用提示。仅跑相关旅程，专属容器已停止并移除。S01b、S02g 沿用原轮次、生成与审批观测和回执，未读 Trace，未改公共任务、Worker、迁移或 OpenAPI。历史另存及正式送验由第 49 票核实。
