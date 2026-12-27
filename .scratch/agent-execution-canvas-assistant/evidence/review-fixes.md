# S02e.6 双线审查修复

固定基线 d0e0483cb，审查头 ed9a327ea。原始报告见 [Standards](review-standards.md) 和 [Spec](review-spec.md)。在独立修复树核实锁文件、依赖版本、解释器与 app、app.main 路径，无 .env。验证仅用合成数据、受控模型、临时文件、SQLite 及一次性 MySQL 8.0.39。下述复验只覆盖本分支，不代替 S10a 联合验收或 S02e.7 切换。

## Standards

1. 三版任务。原 Worker 恢复用例通过，但扩展任务写入架构检查后准确命中 approved_generation.py 和 text_execution.py 两处赋值。审批端现在只核对首版批准身份和任务号，通过运行节点的私有快照交给 TaskService 在创建时统一冻结。架构与生成 API 28 过，跳过的 MySQL 三版用例另用正式迁移库 1 过。逐版核对各自输入摘要、同一操作根、各任务 1 次和首版操作累计 3 次。
2. [普通排队消息](s02e6_queue.py)。原轮未结束时切换审批模式，改前仍受理 other，实收两次。改后任何消息均比较授权修订，带上下文的另查目标。切换模式时两项失效，实收仅原轮一次。只改目标时仍按序受理普通消息。两例通过。

## Spec

1. [专项收件](s02e6_mysql_graph.py)。MySQL 在第 3 个成功模型调用提交时让旧宿主失去租约，早于专项业务回执。改前重启实际发出第 4 笔，丢失原专项结论。现将每项完整响应与结算同事务保存，重启在传输前核对任务、操作、模型、依据与请求摘要，保存业务回执时移除临时响应。原断点与新增断点连续重启，专项前后均为 3 笔，结论仍为“由远及近”，全流程 6 笔。
2. [等锁撤权](s02e6_mysql_authority.py)。最初只轮询检查点错过锁等待，按阻塞线程计数也未能稳定定位。改为先延迟一次检查点写入，在空库唯一工作负载中跟踪会话表实际锁等待，逐次放行检查点 UPDATE，直到 SELECT 等锁再撤权。旧逻辑实收 1 笔，改后先持进展锁、会话锁，再校验资格、材料与模型，实收 0 笔。停答、失权、离线、人工决定等原断言一并通过。
3. 预演与关联重试。公开 API 中同一问题用完 3 次后关联重试，旧逻辑报告已用 1、剩余 2。首次仅同步正文预演仍失败，补齐工具回执路径。在保存预演时同步问题历史到执行进展，沿同操作继承，不转移原计划送审资格。第 4 次返回已用 3、剩余 0，相关 8 例通过。
4. 旧提案与后继轮。原轮 3 笔、关联后继 1 笔、旧提案复核 1 笔、再关联 1 笔，提供方实收 6 笔，原实现仅累计 5 笔。现锁定审批依据与同操作最新轮次，原轮保留调用，最新轮次同步操作累计及未决标识。复验累计 6 笔。另测后继仍待答时旧提案复核，原先实收 5 笔，现仅 4 笔且画布修订不变。MySQL 人工拒绝与自动批准两种交错顺序均由先完成者胜出。

## 集成回归首败

- test_automatic_review_requires_live_authority 的 retry_allowed 期望 5 笔，实际 4 笔，末笔 503。按 [46](46.md) 核实独立复核失败转人工，保留传输配置、权限和画布断言，新增 unavailable 断言。
- test_canvas_assistant_checks_api 的 lost_write 清理触发器时报 database is locked。lost_write 和 unknown_write 的 DROP TRIGGER 移到工作线程，释放事件循环给原写事务。两个测试文件首轮复验共 65 过，未延长超时。
- AssistantWriteConflicts 的宽松空值比较触发 eqeqeq。用空值合并保留空串和缺值语义，文件级 ESLint 与 pnpm --dir front run typecheck 均通过。无界面布局或对外 schema 变更。

## 可复验入口

修复代码 1ab5d1e9f。依赖与 uv.lock、pyproject.toml 一致，使用只读共享环境并显式设置 PYTHONPATH 为修复树 backend。以下命令在 backend 运行。MySQL 脚本各用新的空库，正式迁移用例另建空库并先运行 `python -m tests.isolated_mysql migrate`。

```sh
e=../.scratch/agent-execution-canvas-assistant/evidence
python -m pytest -q --noconftest "$e/s02e6_queue.py"
python -m pytest -qxs --noconftest "$e/s02e6_mysql_graph.py"
python -m pytest -qxs --noconftest "$e/s02e6_mysql_authority.py"
python -m pytest -qxs --noconftest "$e/s02e6_mysql_decisions.py"
python -m pytest -q tests/architecture/test_generation_worker_boundaries.py tests/test_canvas_assistant_generation_api.py
python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_generation_api.py -k worker_resumes -m integration
python -m pytest -q tests/test_canvas_assistant_structure_api.py -k failed_preview_attempts
python -m pytest -q tests/test_canvas_assistant_checks_api.py tests/test_agent_tool_access.py
python -m pytest -q tests/test_agent_tool_access.py tests/test_canvas_assistant_{compaction,recovery,edit}_api.py tests/test_canvas_text_entries.py tests/agent_execution/test_canvas_contention.py
python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_{edit,recovery}_api.py -k mysql
uv run --frozen --no-sync pylint app
```

最终针对性回归覆盖实收、权限、压缩、接管、编辑、文本入口和最后额度争用，101 过、6 跳过。跳过的 6 项用独立正式迁移 MySQL 补跑，6 项均通过。Pylint 10.00/10。复用前述单项结果，不将多轮交叉回归相加。未调用真实模型，未以本次局部测试代替完整集成回归或跨分支验收。

## 二次复核 · 等待画布锁期间另一组已被拒绝

在 9554b672b 复核规格 304、329。此前复核只验证了模型回包后签发时的竞争。新增[发送前交错](s02e6_mysql_decisions.py)，在两个 API 客户端分别请求自动批准第 1 组和人工拒绝第 2 组。独立连接只控制行锁，不写入提案或决定。

1. 分别持有画布行与审批对象行。让自动请求先等画布，人工请求随后等画布，再释放画布行。自动请求完成入口检查后释放画布，人工请求取得画布锁，等待审批对象锁。
2. 从 MySQL 的 data_lock_waits 确认人工事务在等审批对象、自动事务又在等人工事务。此时模型实收 3 笔。释放审批对象后人工拒绝第 2 组，画布修订未变。
3. 首败时预占前已经读取旧决定。第 1 组的差异和授权修订都未变，复核外发后才在签发时返回 409，实收 4 笔。现在先取得画布、会话和轮次锁，再按项目 MySQL READ COMMITTED 读取最新分组状态及全部决定，发现历史变化即停止。自动接口返回 200，复核状态 unavailable，保持人工可处理。第 1 组 pending，第 2 组 rejected，画布修订未变，实收仍为 3 笔。

沿用上方隔离 MySQL 入口，两次独立空库复验均通过，第二次增加 unavailable 断言。另运行 `python -m pytest -q tests/test_agent_tool_access.py tests/test_canvas_assistant_edit_api.py tests/test_automatic_approval.py -k 'independent_review or automatic_review or automatic_approval'`，33 过。应用 Pylint 通过。未重跑并行集成树的全量测试。
