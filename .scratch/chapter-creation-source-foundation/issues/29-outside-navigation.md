# 29: 越界定位与全文阅读

**What to build:** 从新建和编辑入口定位越界增删改和合法改动，不能精确对应时仍可读两侧全文。（S06b 用户故事 38、40、41、42、53、55、56、92、93）

**Blocked by:** 05, 26

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。难以穷举的定位和范围另用合成原文调用实际业务契约做无模型补验。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。新建和已有章节分别复用 S03 越界样本，由真实任务提供两侧正文。

- [x] 从报告可见整份拒绝原因和查看入口，保持冻结原文及未经裁剪的完整返回稿。获准的坏灯和方位修改与未选的「她沉默。」变更均能看到。
- [x] 分别核对插入、替换、跨未选段删除、重复同句及两处授权间隔。准确指出可确定的越界位置与原因，整段删除能从原文侧找到。
- [x] 相邻合法范围与有间隔范围分开判定，不能误指另一处同文。只将已判明越界且完整安全的返回稿作为被拒稿展示。
- [x] 无法可靠细分差异或超过精细计算能力时仍可阅读两份完整正文，说明定位限制，不给虚假精确位置，也不放宽拒绝。
- [x] 键盘及触屏能逐处查看、返回报告并保持意见和焦点。窄屏切换两侧不丢位置，无需悬停，查看不新增生成或应用。

## Comments

- 在 0ac136236 上先复现。公开接口用例中新建稿无数据，正式章节缺冻结范围。Chrome 的第 6 处只显示替换和段落，不能区分授权。Node 用例最初无法区分边界和重复句，另补末尾无换行的重复整段，先失败后通过。保留 S03 第 03、18 票原记录。
- 使用 Node 24，根目录执行 `SOURCE_REVIEW_PORT=16129 SOURCE_REVIEW_API_PORT=17129 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/sourceComparison.browser.mjs --outside`，隔离 SQLite 和存储、Chrome、实际 Worker、本地合成提供方。source-review-KSqtOi 中编辑任务 3341d0426f854f7ca3b463dc9881e35e、新建任务 7c9a06858a7b45f892b1c88539f9c92b 都返回 outside_selection、applicable=false。原凭据及目标读取两稿，逐字核对原文和完整返回，错误凭据、项目和目标拒绝。检查和修复每个入口各实收一次，核对坏灯和方位两项与车尾意见。
- 1440 宽键盘定位「另一侧 → 车尾」「沉默 → 开口」，375 宽触控两侧、上下处及报告往返，焦点仍在报告、意见及阅读位置保留。任务受理会新增修复回执，故从可查看时起对比本机暂存，不含「她开口。」且查看后不变。无应用入口、无额外生成、正式稿与历史不变，新建未创建章节，编辑后仍能手写保存。
- 同命令换 `--large-rejection`，source-review-PyTmHw 两入口都收到额外 600 字，完整两侧及拒绝原因保留，显示无法可靠定位且无精确标记。未用真实模型或业务资料，未验跨用户撤权或物理触屏，使用 Chrome 触控模拟。
- backend 独立执行 `uv sync --frozen --offline`，用 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q` 分别运行 `tests/test_chapter_one_shot_tasks.py -k consistency_and_optimization` 和 `tests/agent_validation/test_selection_scope.py tests/test_source_consistency_worker.py`，2 + 16 项通过。覆盖相邻、间隔、重复句、边界插入及范围判定。Pylint 10/10。本树 app.openapi() 离线导出避免访问其他端口，只有 rejection 路径和 RejectedRepairRead 变化，front 执行 `corepack pnpm run openapi:gen` 与 `corepack pnpm run typecheck`。根目录 `node --test front/tests/rejectedRepair.test.mjs` 两项通过，覆盖 Unicode、整段删除、跨间隔删除、替换、重复和降级。
- 补齐末尾无换行的重复段后，source-review-PvNRgK 再跑 --outside 通过，两次 typecheck 均通过，隔离服务均已关闭。
