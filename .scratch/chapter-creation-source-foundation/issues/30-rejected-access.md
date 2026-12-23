# 30: 不完整结果与读取权限

**What to build:** 截断、取消、资料缺失或越权时只给安全说明，任务进度、列表及通知不泄露稿件。（S06b 用户故事 36、40、43、45、48、91）

**Blocked by:** 05

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。从现有任务入口核对公开进度、终态、详情和越权读取，兼顾未建章任务。

- [x] 对截断、格式损坏、无法完整核实依据、取消或普通执行失败仅展示可核实原因和可用资料，不拼接残片，不提供返回稿应用。
- [x] 在运行中观察公开进度，未核验的修复正文不流式下发。原始提供方响应、异常堆栈和稿件正文不在通用列表或通知中散发。
- [ ] 在另一个用户、项目、章节和独立新建稿下尝试读取同一结果，并在撤权后重开。只允许有原任务权限且归属匹配的读取，错误反馈不泄露任一侧正文。
- [x] 旧任务没有完整被拒稿或目标已删除时，明确资料不可用并提供安全去向。不从日志恢复、不自动重发、不用其他轮次或同名目标替代。
- [ ] 原报告及仍有权访问的历史保持可读，核对未改动当前稿、其他人的输入、正式内容和归档。

## Comments

- 基线 a23ca1152，独立工作树和独立 backend 环境执行 `uv sync --frozen --offline`。先复现可解析 JSON 标为 length 仍被采用，丢失原文版本的两种任务均返回 200，旧拒绝原因缺失时通用详情还包含两稿。补齐严格整包解析、冻结依据及通用详情校验后通过。另复现并改正失败消息只给异常类型的问题。仅调整本票，保留 S03 原记录。
- backend 使用 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q`，`tests/test_source_consistency_worker.py tests/agent_validation/test_selection_scope.py tests/test_script_processing_agents.py tests/test_script_processing_tasks.py` 共 26 项通过，`tests/test_chapter_one_shot_tasks.py -k consistency_and_optimization` 两项通过。后者模拟旧记录缺失、依据损坏及章节已删除，再经公开接口读回均为 404，未含两稿。Pylint 初次报 R0916，拆分判断后 `uv run pylint app` 通过。合入 11715bd75 后在 front 用 Node 24 执行 `corepack pnpm run typecheck` 通过。
- 根目录执行 `SOURCE_REVIEW_PORT=16130 SOURCE_REVIEW_API_PORT=17130 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/sourceComparison.browser.mjs --truncated`，另分别换用 `--cancel-repair`、`--incomplete`、`--outside`。Chrome、隔离 SQLite 和存储、真实 Worker 及本地受控提供方。正式章节和独立新建稿在提供方收到「指车尾」后暂停，查 running 状态、详情和列表，再核对事件流、终态、回执及页面。截断为 failed，取消任务 2f49774ecc444a3b9ccbfe50551388c0 和 8ffbd0103ad94c2193cb0c4c21ee69de 均 cancelled。无正文增量、原始响应、堆栈、残片或预览。原稿、处理意见及归档保持不变。每个入口检查和修复各实收一次。缺正文场景在正式章验证。越界场景验证原凭据可读，错误凭据、项目、章节和草稿不可读。
- 权限沿用原任务提交凭据和目标归属。项目没有独立账号撤权机制，未验证真实跨用户、撤权后的他人输入。旧记录和删除目标已验证接口，未逐一在浏览器重建旧库页面。通知验证覆盖公开任务事件，未单独验证系统级通知。
- 合入后复跑 --truncated 和 --outside 通过。任务 d5adc162bffe403391ccb3a00974a790 和 d10a04656c0b415fb1517d4496dd0fad 均返回安全说明，未提供应用。隔离服务已随脚本清理。

- 基线 `3140a41d6`，按 46 票隔离方法换用 16147 / 17147。`sourceComparison.browser.mjs --legacy` 先获得完整越界结果，再仅在临时 SQLite 移除任务 e4259a8a1a964ac18751f95beafca9f1 的被拒正文模拟旧记录。原凭据读回 404，重开提示任务不可用并可返回章节列表，原报告“指车尾”、原文及历史仍在。`--deleted` 通过公开接口删除 cb5d90f45d2443d6aca04c3a9213ce18 对应章，创建另一同名章，旧链接未打开替代稿，返回 404，页面显示英文 Chapter not found，有返回入口，主动打开同名章后才见“同名新章”。两组均实收检查和修复各一次。
