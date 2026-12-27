# 65: 保存中续编与暂存恢复

**What to build:** 分开恢复镜头和正文的已存内容及未存输入，晚到回执不覆盖新修改。（S09a 用户故事 41、117、121、122）

**Blocked by:** 55

**Status:** ready-for-agent

**验收边界**　经真实业务入口和公开接口配隔离 MySQL 复现交错。任务沿用实际 Worker 与本地受控提供方，核对各方回执、受控端实收及独立重读，不调用真实模型或媒体。

**规格对照**　I-01

- [ ] 在镜头及视频正文保存途中继续编辑，交错送达前后两次回执，每次只结清所对应的输入，最新修改仍可恢复。
- [ ] 模拟网络中断、浏览器暂存失败与重开，分清后端已存、未存文字与待核对内容，失败可见且不误报成功。
- [ ] 按实际主体、租户、方案和位置隔离暂存，另一获准会话只能重读正式可见内容，旧暂存不自动覆盖新正式稿。
- [ ] 滚动、预览、临时勾选及取消不冒充内容修改或阻止离开，恢复不自动购买生成。

## Comments

基于 e5bb54620，依赖 55 的正文编辑、取消、撤销和方案 PUT 已可用。实现 366141f25，未修改公共接口、生成客户端、迁移或共享存储格式。沿用故事 41、117、121、122 和 I-01 的浏览器、公开 API 与隔离 MySQL 边界。复用方案编辑权和 usePlanDraft，镜头单表单保存稳定编号与插入位置，视频文字分镜头、拍法、位置和用途暂存。

- 65.1 已验。首轮页面关闭使待收回执报错，保留等待错误后复现镜头创作意图和视频正文分别被禁用，fill 均超时。修后两处均能在保存中续编。同一窗口保持串行写入，暂停真实 PUT 回执，另一浏览器接管并先收到后一修订，旧回执晚到仍保留原窗口续编。关闭重开后核对正式稿、明确恢复、取消和独立 GET。末轮章 613ad025、方案 d014f0e4、镜 ad5a86b2，正文 13/14、镜头 15/16。
- 65.2 已验样本。两处恢复按钮修前分别超时，修后重开先展示正式稿，待核对内容需主动恢复。视频 PUT 模拟断网后局部报错但顶部仍显示方案已保存，断言 1 != 0，修后显示未确认。浏览器一次写入抛 QuotaExceededError，提示暂存失败且输入保留。未验持久不可写后强制关闭，无法承诺恢复未写入内容。镜头沿用既有离开确认，确认离开仍保留成功暂存，编辑区取消可清除。
- 65.3 部分。另一独立浏览器未见未存文字，接管及重开不自动覆盖新稿，第二段和图片正文经独立重读。复用真实主体、租户、项目、章节实例和方案键。未单独切换租户或主体复测，同一浏览器共用存储的其他标签页接管后可核对同一主体的暂存。
- 65.4 部分。取消及重新进入、素材勾选与手动保存无额外任务、分析、方向或媒体请求，画布列表不变。未单独穷举滚动、预览和临时勾选后直接离开的组合。未跑全布局、全量回归或阶段视频正对照。真实语义、费用未验，未观测用量未知。

复建使用无项目 .env 票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 运行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。核空 37165、38165、39165。MySQL 8.0.39 临时容器仅绑定 127.0.0.1:39165，每轮新建 jellyfish_check_s09a65 加独立后缀的空库，设置 CANVAS_BROWSER_DATABASE_URL=mysql+aiomysql://用户:合成口令@127.0.0.1:39165/库名、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --continue。合成清晨章节、正式剧本、拍摄方案、双段视频和独立图片。早期未设置数据库 URL 使用独立 SQLite，末轮双接管 MySQL 退出 0。pnpm --dir front run typecheck 通过，pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PlanShots,PromptWriting,ShootingPlanName,ShootingPreparation,VideoPrompt}.tsx tests/planShot.browser.mjs 无错误，测试脚本保留四处既有 console 警告。初次 lint 的块内函数声明已改。保留既有 Vite 样式、动态导入和 Node 弃用警告。13 处自建运行目录及临时日志已清，独立容器已停止自动移除。

自动审批拒绝从集成分支向本票树同步，理由是集成仅由合并代理负责。交合并代理处理，特别核对 PromptWriting、ShootingPreparation、ShootingPlanName 及 planShot.browser.mjs 的同期修改，合并后需复跑类型检查及上述用例。

### 集成复验

b454cb407 上沿用单个 WritingContext，增加 draftKey 与 writable，保留修正、过期、同步与续编入口。pnpm --dir front run typecheck 及 PromptWriting、ShootingPreparation、ShootingPlanName 的 ESLint 通过。独立 MySQL 8.0.39 回环 39165，库 jellyfish_check_s09a65merge。首次初始化未完成连接中断，确认就绪后按上述环境运行 node front/tests/planShot.browser.mjs --continue 退出 0，章 3a474686、方案 4edf13fd、镜 34f67dee 修订 16，手存及两次重读无额外请求。既有 Vite 和 Node 警告。
