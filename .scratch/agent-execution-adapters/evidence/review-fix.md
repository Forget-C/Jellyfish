# 双轴审查修复与定向复验

审查点 176216f18，固定基线 202b7220f。修复提交 f044f5dda，应用树 e56b0b812d05dfc356cd8b214668dc2372cbdf51。保留[审查前回归](47.md)、[原四项失败与安全对照](45.md)及[精简策略边界](10.md)。本文限于修复及定向复验，完整后端、成本复验和最终签收另计。

## 模型外发与工具接管

[回环提供方测试](../../../backend/tests/agent_validation/lab_safety.py)经原公开接口、实际 Agent 和 Worker，合成归档与隔离 SQLite。通过[触发器](../../../backend/tests/lab_interruption.py)回滚下一笔预占或工具结果写入。未替换业务校验、执行结算或采用。

- 首轮提供方将指令放在正文中，未触发目标分支，不能作为反例。改成完整的 tool_calls 后，length、refusal 和 content_filter 三项均误放行。修复后异常结束优先，均仅实收一次，保留原原因，任务零，后续请求零，最终 LAB_REPLY_INCOMPLETE。
- 下一笔预占回滚时，读图直接把内部“红色”作为最终答复。内联精简首次使用纯文本返回给要求工具结构的模型，实际进入格式回退，改用请求声明的结构化工具名后仍复现重复推理。区分嵌套回执并保存精简工具结果后，两项通过。
- 前移到工具结果写入回滚时，两项再次失败。改为在调用结算事务内按轮次、工具及调用保存原始回包，接管时复核后还原。工具结果保存后同事务移除临时回包。两工具、两断点均只实收外层指令、内部推理、外层答复各一次。最后请求的工具内容与内部结果相符，结束事件交付外层答复，内联精简工具累计一次。此处没有新增读图工具计数，原[45](45.md)边界保留。
- 三种异常指令、两种窗口越限、两种已发未决接管、四种可接管断点分别核对。已发未决仍拒绝重发，迟到仅结算原调用。

## 旧回归与规范

- 五项取消相关测试的合成 TenantAccess 缺少身份提供方，补入原单用户提供方，继续走实际资格校验。旧库升级按原列名比较所有旧值，另核对五项既有新增字段和 execution_progress 为 SQL NULL。
- before-video 和长读图的成功接管在预占外发之前中断，另保留已发未决的独立拒绝对照。读图比较已保存的模型可见摘要与接管后的实际请求，按偏移量取回原文。视频路径继续核对归档首帧、时长及任务事件。
- 超长回执使用 520 次 rain，完整请求须在合成 4096 窗口内。最小回执曾尝试超长引用，仍超过整轮窗口。最终在合成 4096 窗口内将单条工具结果上限收紧为原 512 窗口对应的 128，保留摘要不可用、任务标识、长度和去重断言。原 512、4096 窗口配 2000 次 rain 的拒发对照继续运行。产品限额未调。
- 同名轮次 stop 原失败发生在测试侧同步 BEGIN IMMEDIATE 观察。移到线程等待，保留原锁及零任务断言，避免阻塞同一事件循环释放写锁。重复通过只证明本次样本。
- 同步[任务重启架构](../../../docs/development/architecture/task-execution.md)、供应商授权及回执契约、精简重试 409 说明。提取重领阶段常量、压缩历史不可变记录和压缩测试模型配置，保留各事务的历史重读。
- 8000 已有监听，未访问或干预。当前工作树以 uvicorn app.main:app --host 127.0.0.1 --port 0 --lifespan off 取得 53020，临时将本树 fetch 端口指向该进程，执行 pnpm --dir front run openapi:update 后恢复脚本并关闭独立服务。逐键比较 OpenAPI 仅变更章节精简重试路径，生成客户端仅保留 StudioChaptersService 的说明及 409 映射，去除无关文件末尾新增空行。

## 验证

后端使用独立 HOME、TMPDIR、SQLite、Python 3.12 和共享只读依赖，uv run --no-sync 执行。外部模型只用本机受控提供方或原测试传输，未验证真实模型质量。

- `python -m pytest -q --tb=short tests/agent_validation/lab_safety.py tests/test_lab_{chat_api,chained_media,chat_revision_api,stream_execution,chat_compaction_api,execution_access}.py tests/agent_validation/lab_tasks.py`，90 通过，lab_tasks 的 MySQL 参数缺少专库配置跳过 1，97.63 秒。
- `python -m pytest -q --tb=short --noconftest tests/agent_validation/lab_{stream,nested,compaction}.py`，14 通过，85.04 秒。
- 补上长读图回执逐字比较后，`python -m pytest -q --tb=short tests/test_lab_chat_revision_api.py tests/test_lab_stream_execution.py tests/services/test_task_worker.py tests/test_access_migration.py tests/test_experiment_sessions_api.py -k 'True-True or interleaved_sessions or text_cancel_during_provider_call or keeps_remote_cancellation or clear_and_delete_block or cancelled or upgrade_requires_known_origin'`，13 通过，55 未选中，14.65 秒。含上组复跑，不相加。
- `uv run --no-sync pylint app` 退出 0，10.00/10。前端 `pnpm --dir front run typecheck` 对生成版及去除空行后的提交版均退出 0。
- `python -m tests.agent_validation.simplification_retries` 退出 0，七组实收合计九次。数组退回普通格式和 503 技术重试各两次，围栏、残缺 JSON、缺说明、结算取消和停用提供方各一次。获准模型修复仍无精简产品许可，保留第 10 票未进入状态。
