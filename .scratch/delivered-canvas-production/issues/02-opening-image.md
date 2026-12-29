# 02: 起始图补模开拍

**What to build:** 接收缺模型的起始图，补选模型后用原正文和绑定原图生成并核实实收。（S10b 用户故事 7、10、21、22、25、29、31、117）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**规格对照**　C-01、D-01

**验收边界**　从章节「画布」进入 S09b 实际交付的配对画布，经真实浏览器、公开接口、隔离 MySQL 和文件存储核对。执行用实际 Worker 及本地受控提供方，按回执、实收和独立重读判定。

**取证**　操作前列出应保留、变更和禁止发生的结果及调用。区分准备、交付、制作与恢复，未知不计零。若本票改变智能调用、输入处理或接续，按 S01b 交接复建样本、覆盖及缺口，业务判定不依赖 Trace。

- [ ] 复建「晨光落在厂房」和仅一张整镜图，先确认通用占位、缺模型阻塞和零生成。
- [ ] 选模并重新预检，核对实际展开与适配正文、位置、图片数量和原件内容，取得可回看的具体结果。
- [ ] 改换图片模型后旧代号不得直接外发，保存前后的原正文不因适配被覆盖。提供方收到的是核定的整镜图，未附加相邻段参考。

## Comments

基线 `2c26ec4b2`，从工作树根目录运行 `node front/tests/planShot.browser.mjs --produce-still`。复用 [S09b 71](../../shooting-plan-canvas-delivery/issues/71-handoff.md) 的完整正文交付，按 [S10a 复建环境](../../independent-canvas-production/evidence/replay.md) 清空环境。Node 24.22.1、Playwright Chromium、项目 Python、独立临时文件目录，MySQL 8.0.39 每轮新容器和空库 `jellyfish_check_s10b02_` 加随机后缀，回环端口 20201，前后端 20202、20203。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、PLAYWRIGHT_CHANNEL=chromium。

- 预定一镜三位置，只制作 opening 一张。原文「晨光落在厂房」及末尾的绑定必须保留，整镜原图排第 1。缺模型、交付、换模后的旧凭据、重读均不得触发生成。仅新预检放行一次图片编辑，拒绝相邻段替身图、视频或额外文本调用。
- 首败在模型菜单，按 option 定位命中了 Ant Select 隐藏的无障碍节点，等待可见超时。改点可见下拉项。首轮成功画布 0a6bcbfb、运行 ed50a159，实收一张。随后补查重开、制作归属和调用增量。没有改动产品逻辑、智能调用、输入处理或接续。
- 复验通过。准备 1 项任务、章节分析 1，交付增量 0。章节「画布」列表重开首交 b175f8c4，镜头卡 59fe3d17 的起始图 333e0fd8，修订 1 缺模型，展开 `晨光落在厂房[media:1]`，MODEL_REQUIRED 且无预检凭据。打开详情可见系统默认模型，手选 gpt-image-1-mini 后重读修订 3，再换 gpt-image-1，修订 4。旧凭据提交 409，无新增任务或媒体请求。两次预检均展开 `晨光落在厂房image 1`，仅 d14e1fa5 位于第 1，最终未指定比例和分辨率档。
- 浏览器单卡确认，运行 eade3078、任务 a940b3e6。实际 Worker 向本地受控 /v1/images/edits 发一笔，模型 gpt-image-1、n=1、正文同新预检。附件逐字节等于上传的整镜图，无后段 e78e720a。独立会话查回同一回执，任务成功，当前结果集 fe4f311a 的唯一文件 b64bc32b 下载 SHA-256 与提供方一致（2d2fd0eeb8cb 开头）。重开后原文与绑定不变，仍为一次运行及同一结果集。恢复无新增媒体，文字 calls、检查、视频提交全程各 0。专业调用无独立计数，未测真实服务、用量、费用、集中制作、视频运行、选片、验收与 Trace 导出。
- 两个 mjs 的 node --check、pnpm --dir front run typecheck、git diff --check 通过。沿用 Vite 样式嵌套、动态导入与 Node 弃用提示。
