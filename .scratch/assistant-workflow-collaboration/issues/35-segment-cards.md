# 35: 分段规划和建卡

**What to build:** 按镜头卡、拍法及模型条件规划多段并准备生成卡，重复执行复用原卡。（S11 用户故事 28、56）

**Blocked by:** 07, 21

**Status:** ready-for-agent

**规格对照**　E-05

**验收边界**　从真实方案或画布经公开 API、隔离 MySQL 与存储核对，智能工作沿用实际 Agent、Skill 和工具，后台走实际 Worker。区分讨论、业务写入和制作请求。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 由镜头卡汇集实际设计，按当前拍法、目标模型能力和承接关系展示一镜多段的制作位置，不增删故事镜头。
- [x] 获准后创建对应生成卡及连接，按位置查回原镜头和真实配置，画布重开仍可定位。
- [x] 重复准备同一范围复用已有卡且不多接线，核对制作、验收请求为零。

## Comments

从 46942ec74 开始，07 已通过点名镜头与具体片段的版本定位，21 已通过关联组核对和独立重读。此处直接在当前镜头的「更多制作操作 → 规划并创建」核对本拍法，沿用同一窗口的整组确认。制作连接沿用镜头的 productions 归属，前段无素材时明确显示等待，不凭空接首帧。已有首帧的两段可能涉及不同模式，不按单模式推算智能接点。更新与主动移除另见 36。

首败在新路径等待「请求智能规划」8000 ms 超时。0d09adcfe 在新空库运行通过，画布 c738caf28da95c2988c51c18a322c154。受控端读到「无对白，三声敲击」，过短建议被拒绝，合法建议将 12 秒按 7、5 秒使用，planning-default 分别配置 8、5 秒，前段交接与后段起始一致。确认前公开重读未变，保存仅多两张视频卡，原故事板未变。再进入显示沿用两个来源、确认创建 0 张不可用，重读修订与文档一致。整个专项共 8 次助手请求，运行控制中 calls、check_calls、media_calls 全空。类型检查与差异检查通过。Vite 有既有 CSS 嵌套、动态导入警告，首败刷新时另见连接取消警告。

复验在无业务 .env 的独立工作树，Node 24、Chrome、独立回环 MySQL 8.0.39。每轮新建 jellyfish_check_s05b_t29s11i35_ 前缀空库，设置 CANVAS_BROWSER_DATABASE_URL 指向该库，CANVAS_TEST_PYTHON 指向同版解释器，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，JELLYFISH_BROWSER_OUTPUT 指向独立临时目录。运行 node front/tests/shotJoin.browser.mjs、pnpm --dir front run typecheck、git diff --check。S01b 可按画布、会话请求、read_canvas、镜头、位置和生成卡 ID 复核。未新增任务入口、任务读写、模型、迁移或 OpenAPI，未验证全部主题、窄屏与多拍法并发。

合入 bbc3c1e91 后于 7735b6a75 补验，画布 7bd44e041c8c5e2cbcd7571f662f4160。重开由原镜定位第二张制作卡，实际选中其完整 ID。会话末轮 script-planning 和 read_canvas 对应 door，无 generation、proposal 或错误，全部专项断言通过。
