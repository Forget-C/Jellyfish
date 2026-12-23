# 72: V3 执行时序联验

**What to build:** 用实际 Worker、Agent 和受控提供方实收核对撤权、恢复、计量和旁路写入。（S02d 用户故事 62～102、138、139）

**Blocked by:** 69

**Status:** ready-for-agent

**交付范围**　G 集成。沿用 S02b 受理与恢复，按适用路径复用 S02c 预算与停止规则，Agent 复验按需复用 S02a 开发入口。

**验收边界**　V3 经公开任务、隔离后端、独立实际 Worker、Agent、Skill、工具及本地受控提供方。复用各票证据，重点复验交界处。

- [x] 对照默认 admin、A1 管理、A2 操作、A3 读取、A4 无权、B1 管理及同用户不同成员身份。API 与 Worker 使用相同权限事实，核对真实目标、任务列表、双方回执及事件续读。
- [x] 在排队、待答、审批、取材后、每次实际发送前后、接管及采用前改变条件。分开观察降权、失读、成员失效、临时异常、操作撤销、依据变化和停用模型。
- [x] 覆盖工具反馈、重试、压缩、检查点、聊天、独立后台任务、远端轮询、迟到回调、草稿旁路及首次交付。核对提供方实收次数与内容、工具反馈、额度、占用、实际生效和重读结果。
- [x] 验证正常完成与受限停止均有证据。未授权动作、错属结果、重复生成、审批复活和预算重置为零。未知回执不盲发，已停止不自动复活，受控试验不评价真实语义。

## Comments

V3 在 `b34d0a2d5` 启动，续跑于 `ea0384842`。两版之间只有 74 的浏览器夹具及旅程、票据变化，未改变本次后端执行路径。新增两条参数化回归，无生产代码变更。使用隔离 MySQL 8.0.39、READ COMMITTED、临时 MinIO、SQLite、回环受控提供方与合成内容。无真实账号、模型语义、生产升级或 S06d 联验结论。

- **受理、执行和重读。** 用 `tests.isolated_mysql migrate` 到 `69ad3f92bc11`，`tests.isolated_mysql pytest -q tests/test_task_worker_access.py` 既有 16 项通过。默认 admin 在独立 Worker 进程实收一次。队列降权、领取后失效、临时无法恢复、重启换人、两租户同名用户并行、在途失权和恢复均按原目标核实。新用例 `test_private_receipt_follows_initiator_and_membership` 与 `test_approved_canvas_edits.py::test_mysql_concurrent_workers_execute_group_at_most_once` 共 2 项通过。A2 发起私人创意，当前用户切到另一租户的 A2 管理员后，Worker 仍按原 A2 执行一次。A1 管理、A3 读者、A4 无权、B1 管理及另一租户的 A2 均看不到列表项，状态、结果和从游标 1 续读均 404。切回原人能重读结果和成功事件。并发画布审批仅应用获批组一次。
- **实收和预算。** 在第二个正式迁移的空库运行 `test_task_dispatch.py::test_identity_correction_checks_each_round` 及 `test_chapter_one_shot_tasks.py::test_mysql_task_subscribers_resume_while_worker_is_running`。首轮 SQLite 3 项通过，MySQL 三项因 pytest 夹具和测试在不同事件循环取连接失败。显式使用 pytest asyncio 标记后整组 7 项通过。章内身份自动修正首轮或第二轮回包降为只读，实收分别 1、2 次，公开用量一致，章内容未变，恢复后不再发。合法路径实收 3 次且实际采用两轮修正。工作中断开事件订阅后可按游标续读。
- **独立执行者。** `tests/agent_validation/test_mysql_takeover.py` 分别在六个新空库运行 `test_takeover[normal/resume/revoke/stale/cancel]` 五种参数和 `test_late_unconfirmed_request`，6 项通过。沿用该夹具按模型建库，真实 HTTP、独立 API、Worker 进程及回环提供方。工具反馈进入第二次请求，旧进程恢复不重复发布。待答时撤销授权或正文变化，原追加请求 409，实收一次。迟到回包只补 75 个输出 token，原结果不变。未知期保留占用，明确重试后总实收两次，输入 480、输出 150，重复查回执未新增请求。
- **执行交界处。** 另在上述正式迁移库以 `-k mysql` 复验 `test_approved_canvas_generation.py`、`test_canvas_assistant_generation_api.py`、`test_canvas_assistant_followup_api.py`，5 项通过，35 项未选。覆盖原生成回执、指定版次、停止审看、取消和失权。画布部分使用受控 HTTP 传输，独立进程复核停止后恢复。共享 MySQL 组与 SQLite 补验按入口分组，不据此推断每个组合都已在两种库运行。
- **同版补验。** SQLite 及合成旧库下，`test_legacy_execution`、`test_task_dispatch`（新增修正前）、`test_agent_tool_access`、`test_lab_execution_access`、`test_event_access`、`test_remote_media_task_events`、`test_approved_canvas_edits`、`test_canvas_assistant_generation_api`、`directing/test_first_delivery`、`test_automatic_approval`、`test_canvas_assistant_skills_api` 共 94 通过、2 跳过。另跑 `test_approved_canvas_generation`、`test_canvas_assistant_followup_api`、迟到划分、取回失权、成员矩阵与共享进度共 22 通过、4 跳过。六个 MySQL 跳过项均已在上面分组补跑。确认旧审批与检查点不转授、无标识请求不盲发、有远端标识只查原请求、事件失读终止、分镜撤权不写草稿、首次交付只读核对不改修订。受控视频远端以 HTTP 传输夹具记录，不把它计为真实供应商。
- **42 补证。** 同版实际 Agent、Skill、工具、实验室压缩及独立辅助复核走回环 HTTP。成员失效时压缩实收保持 4，重新获准后显式压缩到 5。复核 503 仍获准才再发，失权后实收保持 1。文本预演修正两处分别撤权时仅实收 1、2 次。工具反馈、截断修正、停用模型、原文变化或额度不足时无后续未授权请求。结合上述章内自动修正用例，实测范围内未见越权新增动作、错属结果、重复生成、审批复活或预算重置。未穷举各领域所有语义分支。
