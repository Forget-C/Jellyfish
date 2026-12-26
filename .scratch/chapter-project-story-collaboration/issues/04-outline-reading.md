# 04: 项目大纲按章阅读

**What to build:** 按章序读正式概述，保留空缺并标明旧摘要，改措辞后局部刷新。（S04b 用户故事 4、56、77、78、82）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从项目「创作 → 故事资料」进入真实浏览器，沿公开 API、隔离后端和 MySQL 回查章节。对照规格路径 H。

- [x] 按完整章序纵向读到正式概述，在无大纲、已失效及仅有旧摘要的章节保留位置并分别说明状态。
- [x] 用可辨识文字核对正式概述、旧摘要回退、检索命中和原文预览，旧摘要不升级为正式大纲。
- [x] 从项目进入章节修改概述，保存前其他入口仍读原值，正式保存后只更新相关显示和检索。
- [x] 重开确认原文、其他章、身份和关系不变，查看、普通保存和打开缺口均未触发生成。

## Comments

- 首验基线 644f9c68d 无项目大纲入口。首轮展示将无效概述显示为尚未生成，现用正式保存的大纲依据判定待更新。读取和检索复用章节列表，不另存大纲，不将未保存分析用作正式概述。
- 59a75d1c1 已含 02 入口。以独立 TMPDIR、CANVAS_BROWSER_DATABASE_URL、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 运行 Node 24 的 `node front/tests/chapterSingle.browser.mjs --project-outline`，端口 36004、39004。隔离 MySQL jellyfish_check_s04b04_744efcf5c0、Chrome、实际 Worker、受控提供方，车间章 efe5cdfa-3f90-4ab9-b2a8-c5ee41363437，任务五项、受控请求六次，剧情事实 2/8。库已回收，标识仅供追溯。
- 项目故事资料按车间、离岸、夜行顺序展示。镜匣只命中历史摘要，码头只在原文预览。由项目进入车间章将「随即」改为「很快便」，预览未改正式检索，保存重开后仅新词命中。原文、身份、事件、关系、另两章和空项目身份列表保持原值。另改原句使听闻依据失效后展示待更新，撤去新词命中。进入夜行空缺未触发生成。
- 独立 MySQL jellyfish_check_s04b04_efc0588656 运行 `pytest -q tests/agent_validation/test_mysql_outline_search.py` 通过 1 项，已回收。前端 typecheck 通过，lint 沿用 4 错误 10 警告基线。04 Pylint 10.00。OpenAPI 从本树 TestClient 读取并运行 openapi:gen，合并后核对相对集成树仅增加 ChapterRead.outline_needs_review。
