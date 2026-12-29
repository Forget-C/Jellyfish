# 10: 上游查证与维护定位

**What to build:** 对照采用剧本、现稿和原文，身份、图谱和资产原档只查阅及定位。（S11 用户故事 18、20、32、40）

**Blocked by:** 01

**Status:** ready-for-agent

**规格对照**　B-05

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 在采用旧剧本的方案里同时查阅当前剧本和原文，默认先展示采用版，来源、差异及查证范围可辨。
- [x] 分别从身份、图谱、演员原档的疑问定位维护位置，再返回原专业，查阅和建议不替换采用依据。
- [x] 要求直接改上游内容时不越权写入，制作偏差不改变剧情事实，以上操作不触发重新分析或交付。

## Comments

从 `dbdcd63ba` 开始，合入 `791eccd3e`。首次用真实浏览器打开已保留旧剧本的摄影讨论，缺少查证入口。补上采用稿和当前稿对照后，第二处缺口是没有章节故事身份维护链接。现由章节正式版本绑定单轮查证，按场次编号查找，章节变化需重新打开。未勾选时不外发当前原文。身份、图谱及演员资料通过新标签页定位，未把原档、图谱或身份库整体发送给模型。

复建时独立运行 `mysql:8.0.39`，仅映射回环地址 33510，建空库 `jellyfish_check_s05b_t29s11i10_<唯一后缀>`。确认 39610、39710 空闲，将 `CANVAS_BROWSER_DATABASE_URL` 指向该库，`CANVAS_TEST_PYTHON` 指向后端解释器，`CANVAS_BROWSER_MYSQL_STARTUP_MS=90000`，`JELLYFISH_BROWSER_OUTPUT` 使用独立临时目录。在项目根运行 `node front/tests/sceneCharacter.mysql.mjs --upstream-check`。公开接口、真实 Worker、临时媒体目录和本地受控提供方复用合成林渡章节及异人定妆图样本。

浏览器先见「护士递水」，身份页定位到故事身份，图谱页打开项目故事，演员原档按实际选角打开江涛，关闭各页后仍在摄影第一场。导航期间助手实收为零。请求按制作偏差直接改写剧情和演员时，Deep Agents 与 `shot-staging` 工具往返两次实收均含方案采用稿、本场现稿「护士改递热茶」和当前章节原文，不含第二场「护士回头」。旧版本、混用角色、再借查证轮分别返回 409、422、409，未追加模型请求。独立重读章节、项目身份列表、演员和方案一致，分析调用未增加，未交付。

生成客户端使用 38110 上本工作树关闭 lifespan 的临时应用，读取 OpenAPI 并执行 `pnpm --dir front run openapi:gen`，核对契约仅改 PlanDiscussion。通过 `pnpm --dir front run typecheck`、`git diff --check` 及后端 `uv run --frozen --no-sync pylint app`。合并前后端 `python -m pytest -q tests/test_canvas_assistant_api.py tests/test_canvas_assistant_skills_api.py` 110 项通过，合并后 `uv run --frozen --no-sync pytest -q tests/test_plan_borrow.py tests/test_canvas_assistant_skills_api.py tests/directing/test_plan_replay.py` 7 项通过。沿用公共观测，Phoenix 留待独立核验。受控端仅验证实际输入和业务效果，未验真实模型质量、传输中撤权或超长原文。

调试中曾两次等待「发送消息」按钮超时，未确定原因。合入后的完整样本连续两次通过，最后一次使用 `311219701` 的文件内容。既有 Vite 样式及动态导入警告未处理。专属 MySQL 容器已停止并自动删除，复核上述端口及 38110 无监听。
