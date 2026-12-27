# 38: 生成控制与画布成果

**What to build:** 顶部双入口共用容器，按卡或镜头切换，空位置与无源历史可查，打开不全量预检。（S10a 用户故事 59、60、61、102、103）

**Blocked by:** 10

**Status:** ready-for-agent

**验收边界**　使用真实浏览器与隔离后端、MySQL、文件存储，走原业务公开入口。对照编辑、任务和媒体调用记录，核实仅查看或切换不新增生成请求。

**规格对照**　E-01、I-01

- [ ] 从画布顶部两个入口直接打开同一处的「生成控制」和「画布成果」，窄屏可全屏切换，分别保存操作上下文。
- [ ] 无镜头时控制列卡、成果默认文件视图。有镜头时按场次、镜头、拍法、位置和卡片展开，未关联单列。
- [ ] 控制可见缺卡、无成果位置及参考用途、模型、时长、正文准备和任务摘要。成果可见已删来源卡的文件。
- [ ] 明确对应时两视图共享定位，查看不逐卡正式编译、不启动任务，编辑仍回原卡，技术详情去任务中心。

## Comments

S10a 复用 10 和本票确认的浏览器、公开 API、隔离 MySQL 与临时文件边界。首次 Chrome 检查停在顶部找不到「生成控制」。两入口现共用 WorkbenchDetails，保留原有运行历史、任务中心和单卡预检执行，查看仅加载当前文档、运行快照、已选模型详情及所需文件。没有自动连续生成。无契约或迁移改动。

- Node 24、Chrome、空 MySQL 8.0.39，设置 CANVAS_TEST_PYTHON 与 CANVAS_BROWSER_DATABASE_URL 指向本票隔离环境，合成库名前缀 jellyfish_check_s10a38_，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，预留 19338、18338，运行 `node front/tests/productionDrawer.browser.mjs`。画布 23a80c24bf44574cb85db51153a4d2e8 验证空位置、已建卡、按卡查看无成果、390 × 844 切回并打开原卡。查看期间无画布写请求，文本、验收、媒体调用均为空。
- 独立 SQLite 与临时文件补测。旧夹具缺 files.tenant_id，fixture/ 存储路径被拒，冷启动模块转换干扰画布计时，旧菜单断言遗漏专业设计。补齐合成归属、使用 files/、隔离 Vite 缓存并在进入画布前加载列表。原操作断言保留。`node front/tests/generationCanvasFiles.browser.mjs`、`node front/tests/generationCanvasFileExport.browser.mjs`、`node front/tests/generationCanvasChrome.browser.mjs` 通过两入口、已删来源与未知来源历史、预览、筛选、跨页导出、失败重试、原件字节及工作台布局。已查 390 窄屏成果截图。前端 typecheck、变更 TSX 的 ESLint、git diff --check 通过。
- 新用例登记于 chapter-canvas。当前分支独立检查清单首缺 chapterAssistantDestination.browser.mjs，临时目录三方合并 22 待提交的清单并带入其新测试后，check-browser-manifest.mjs 通过 488 项。仍需集成后以实际清单复核。
- 未签收全票。已有数据可展示场次标题和镜头下制作位置、制作角色（含备选拍法），无独立拍法层级。文件浏览沿用真实文件来源，未按历史场次或选片分层。分组折叠与堆叠沿用原编辑定位限制。已删来源使用 SQLite 夹具验证，未通过 MySQL 实际生成并删除再重开。未复验 fileCanvasReturn.mysql.mjs、外部制作、完整参考用途矩阵、多主题多语言布局、实际 Worker 与提供方。未据此签收 39、53 等后续票。
