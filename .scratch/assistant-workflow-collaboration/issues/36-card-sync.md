# 36: 原位更新与主动移除

**What to build:** 区分未改、手改、主动移除及仅配置变化，按有效决定补缺，不重写正文。（S11 用户故事 54、55、56、59）

**Blocked by:** 25, 35

**Status:** ready-for-agent

**规格对照**　E-05

**验收边界**　从真实方案或画布经公开 API、隔离 MySQL 与存储核对，智能工作沿用实际 Agent、Skill 和工具，后台走实际 Worker。区分讨论、业务写入和制作请求。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 在多段生成卡中手改一段、主动移除另一段并保留未改项，重复更新只补合法缺项，不擅自恢复已移除项。
- [x] 配置和正文分开核对，单改配置不重写正文。手改与新设计冲突时先选择保留、采用或暂缓。
- [ ] 原位更新后卡片身份、连接及历史保留，标准界面撤销重做不靠删卡重建，也不发媒体。

## Comments

从 f6c846ba0 核对前置。25 已有保存后重开并逐项核对手改与建议的证据，实时多卡面板接续仍待验。35 已由实际规划、read_canvas 与保存后重开定位证明多段卡及连接。本票仅在现有「更新配置」内增加逐项暂缓，所选项可以从采用或保留退回未决定，既不写保留签名也不计入更新张数。沿用原有主动移除标记及原位配置合并。未改任务入口、读写、模型、迁移或 OpenAPI。

首轮复制依赖后相对链接失效，Playwright 未加载。修复票树依赖后在合成画布 a36c8c6d16f65f37b53a70fe7d5cd91b 选中采用整组，再等该卡「暂缓」4000 ms 超时。复验以 Node 24、Chrome、回环 MySQL 8.0.39、同版后端解释器，在无业务 .env 的票树设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_BROWSER_DATABASE_URL 指向新建 jellyfish_check_s05b_t29s11i36_ 前缀空库、JELLYFISH_BROWSER_OUTPUT 指向独立临时目录，运行 node front/tests/shotPlanning.browser.mjs、pnpm --dir front run typecheck 和 git diff --check。

c6faa5b77 加本票修改复验通过，随后同步 e57ee0387 的 32 方案交付改动，未涉及本票更新路径。画布 3f84624b697d5e7baf8f9f28bc8c36cd，door 删除 gap-0 后重开须主动重建，仅补 original、restored、edited 三项。重复更新 0 张，改秒数不重写正文或种子，首帧无效保留现值。edited 从采用改为暂缓，重开仍可核对，另选保留后只更新点名的 gap-1。撤销保存重读恢复全卡，重做后卡 ID、位置连接、角色、正文、主动移除标记均符合预期。三配色 390、1440 宽度六张截图检查通过，运行控制 calls、check_calls、media_calls 均为空。已有 Vite 嵌套 CSS、动态导入及 Node 弃用提示。

第 3 项部分通过。已验证编辑历史，缺同一卡已有媒体运行历史的正样本，不代签非空产物历史。S01b 可按上述画布、位置、制作卡及修订查回，无新的智能或后台操作。
