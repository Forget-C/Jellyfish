# 50: 范围筛选与原件预览

**What to build:** 按项目、章节、画布、媒体和标签筛选，预览原件和来源，未核清项不混入闲置项。（S12b 用户故事 7、10、51、54）

**Blocked by:** 05, 07

**Status:** ready-for-agent

**规格对照**　G-01、A-05

**验收边界**　从项目文件、全局文件管理或画布成果的适用入口走真实浏览器与公开 API，配隔离 MySQL、私有对象存储。实际受理后以 Worker 结果和独立重读核对。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 组合项目、章节、画布、标签、媒体类型与使用状态查询，从画布带入条件和直接进入文件管理的结果范围一致。
- [x] 在获准范围先筛选再分页，支持长列表搜索、预览原件和查看来源，返回后保留条件与定位。
- [x] 未查清、正在删除和已删除的原件不当作闲置可用项，受限记录不泄露，已核实的仅历史项仍可辨认。

## Comments

- 依赖 05 的 t05.IEIvTS 已证实来源缺失和文档不可读不进入未使用，07 的 t07.Uua0aE 已证实同名画布、原件、来源和返回定位。本票按两个入口复验，保留 07 的双画布与两版本制样。实测边界为回环提供方、Chromium、公开 API、空 MySQL 8.0.39、私有 MinIO、实际 Worker、独立会话重读。文件管理新增生成请求 0。
- 首败 t50.AuUFDr 将项目、章节、画布、图片、使用中、精确标签及搜索词合用，每页 1 件却返回总数 26，预期 1。857c2a042 使获准的显示名与单项标签在分页前参与交集，保留 q 原语义。t50.BA9565 接口断言通过，浏览器等待组合参数超时，已将共享目录接入生成客户端。自动审批拒绝整目录恢复以防覆盖改动，改为逐文件核实仅多一个换行才去掉该换行。
- ee1068fb5 合入 3ad259772，重新从本票 8000 端口运行 pnpm --dir front run openapi:update。核对去除本票两个参数后契约与集成线完全一致，保留 41 报告影响。t50.x5pTPO 项目 0c8def76 从画布 1db2f6a7 查看 1a5862af，核对来源、受限会话及撤权。移除来源卡后该原件仍在同名画布 eb6038f3 使用，原画布未使用只列出另一件并保留 history。检索 25 件同名副本，第二页预览 f1d88182 后返回焦点及搜索词不变。组合标签只命中 0e0b6060，错误标签、媒体、画布、状态和搜索词均为空。入口布局 10 视口 × 中英 × 两主题，模拟触控，不替代 67 全矩阵。
- S01b 18 与 S02g.2 20 交接。GET /api/v1/studio/files 新增可选 search、tag，前者为显示名称或单个标签不区分大小写的子串，后者为单个标签精确匹配。筛选时须读取获准候选的名称及标签，大规模目录性能未压测。没有新增引用、公共任务字段、迁移或 Trace 业务判定。切换任务表后复建相同样本复验来源、历史与跨画布状态。按 backend/tests/support/file_media_access.py 设置隔离实例和实际 Worker，导出 S12A_PYTHON=$PWD/backend/.venv/bin/python，在根目录依次运行 node front/tests/fileCanvasReturn.mysql.mjs、node front/tests/fileUnverified.mysql.mjs、node front/tests/fileDeletionState.mysql.mjs。
- t50.x5pTPO 上述三脚本均退出 0，s12b-ce46129f00e741ba 的 missing 和 unreadable 均恢复，e28fd2b6 删除中未进入闲置。同版 uv run pytest -q tests/test*file*.py -m 'not integration' 为 25 通过、1 跳过、16 排除。最初 PATH 未找到 uv，补入本机工具目录后 uv run pylint app 10/10，pnpm --dir front run typecheck 通过。定向 ESLint 中 useManagedFiles 无问题，07 已记录的测试脚本内部函数错误和四处日志警告仍在。
- 终态复验 t50.Vl5TdX 退出 0。另起空库桶和 API，设置 S12A_WAIT_WORKER=1 与上述 S12A_PYTHON，运行 node front/tests/fileDeletionState.mysql.mjs，见 pending 日志后再启动实际 Worker。未使用依次为原件 8d749084、空、同名新件 907e71c4。原件已删且下载 410，副本 bab4f715、跨租户对照 78825468、同名新件仍可读，桶只减少目标对象，提供方 0 调用。

- 审查复验。86b0a3528 在分页与跨页全选前核对逐件可见报告。范围外项目报告的 SQLite HTTP 夹具由仍命中 clip 修复到移除报告后才重新命中。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 补验。t50.l4IoPR 缺失及不可读均保留，恢复重查。t50.6YoHIc 待清理后启 Worker，未使用由原件到空再到同名新件，副本与异租户保留。画布 312d63bf 返回核对范围、详情和撤权。 首败与复建见[补验索引](../evidence/final.md)。

- 98d6adeda 核对。A-05 t51.MWBBhp 以同组样本区分在用、仅历史、仅归属、未核清、删除中及已删。来源缺失和文档不可读时保留，恢复后未使用均为原四件。本人确认 313ba7f2 后另一会话读 pending，Worker 完成后下载 410。 见[复验与限制](../evidence/final.md)。
