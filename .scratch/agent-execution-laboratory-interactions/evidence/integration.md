# S02e.5 集成审查与修复

以 `84d3d6fc1` 为固定基线，独立审查 `81507e94a` 的 178 个提交和 254 个文件。审查时无未跟踪文件。[原验收与六组样本](73.md)和前序失败记录保留。生产修复 `d0652e5d6` 使用同一组公共裁决、累计层、原会话和正式任务。未改变后台精简策略、章节归属或模型授权。以下定位均相对审查版。

## Standards

1. [生成实验室架构](../../../docs/development/architecture/generation-labs.md)规定历史分页和重连可恢复已保存回复。[历史读取](../../../front/src/pages/aiStudio/experiment/hooks/useExperimentHistory.ts)在第一页刷新时丢掉旧页交界记录。用 Chromium 延迟第二页 1～50，先交付第 101 条和刷新后的 52～101，原第 51 条读取等待 30 秒超时。现在分页待回时保留原交界记录，[结果页重放](../../../front/tests/labResults.browser.mjs)可见第 1 和第 51 条，滚动锚点偏差小于 5 像素，事件游标从 10 补到 11。
2. 判断项 Primitive Obsession / Data Clumps。即时精简和历史解读的二元组改成仅接受具名参数的 NestedCall。预占、原响应复用和内层结算均按工具和调用编号取值。
3. 判断项 Duplicated Code。关联重试与关联轮次在 [split_operation](../../../backend/app/services/chat/lab_activity.py) 一次拆出原操作层和操作活跃时间。会话和任务仍各自持有事务，未决任务集合仍由 TaskService 保存。
4. 判断项 Middle Man。移除只转发的 admit_task_tool。媒体和后台精简提交直接以 effect 申请原轮次许可。

## Spec

1. 跨轮归档撤回（规格第 432 行）。[归档回读](../../../backend/tests/agent_validation/lab_archive_readback.py)在两个已完成轮次之后移除 TaskOutput，保留可读文件。首验长稿与短稿都把“左下角蓝色”交给了下一次实发。现在记录原任务、序位、模态和文件；查询索引及正文均核对原归档。合法回读把原依据绑定到当前轮次，后续实发和写回继续核对。撤回后，索引为空且按原编号查回为 unavailable。缺少归档身份的历史解读不能授权外发。
2. [试模未决外发](../../../backend/tests/agent_validation/lab_text_trial.py)（第 348、357 行）。断流后同稿换键首验 202。修后在会话锁内按指定模型与输入摘要核对当前和清空后保留的未决调用。相同提交身份只查回原回执，断流或部分回包后换键均为 409。独立输入仍能执行。
3. [末次交付](../../../backend/tests/agent_validation/lab_last_request.py)（第 321 行）。审查提出的 unavailable 路径原本已由诊断阻止完成。另用前批成功取得即时稿件、末批只提交后台精简的样本复现误报 turn.completed。修后核实全轮各批，仅在全部动作均为可独立交付的受理结果时以任务号完成。稿件未交付时保留任务号，报告 LAB_REQUEST_LIMIT。
4. [即时精简来源](../../../backend/tests/agent_validation/lab_nested.py)（第 248、254 行）。首验新调用号可将用户未提供的非空原稿送往内层。即时和后台路径现共用来源校验，在工具记账前拒绝错稿。引用前轮需要本次引用原话和同主体上一完整轮的用户正文。两份旧合法样本 test_lab_chat_api、lab_safety 补入合成原文，保留旧断言。
5. 末次决策（第 314 行）。首验主模型未收到末次提示。现于首次、后续和续答实际决策前核对两层可用请求量，跳过原决定回放。剩一次时提示直接答复或独立受理，实际工具仍逐项核准。[关联首轮](../../../backend/tests/agent_validation/lab_operations.py)和末次回执样本对照实际实收。

未发现有明确证据的规格外新增行为。静态审查共 Standards 4 项（含 3 个判断项），主要问题为分页遗漏；Spec 5 项，主要问题为跨轮回读失效文件的解读。

## 复验范围

回环提供方、合成会话和隔离存储。首批红测中 5 个节点失败，另有未交付稿件误报完成和浏览器分页失败。修后分组核对，以下各批有重复，不累计为去重总数。

- [旧回读预算样本](../../../backend/tests/test_lab_chat_budget_api.py)原先只手写无文件和归档依据的观察，修后按失效处理。补入真实合成归档关系后，主模型还会收到修订和观察工具声明，原样本恰好只能发出 5 个整页。补足逐镜核对清单触发末页缩页，保持原 8192 输入上限、原稿和全部断言。与两组归档回读同跑 3 通过。
- 在 front 使用 Node 24 执行类型检查与单测，均通过。Chromium 临时副本将冷启动默认等待时间改为 30 秒，隔离端口 45651，未修改入库等待时间。后端在 backend 复用项目环境运行全应用 Pylint 10/10。
- 从 backend 运行项目环境的 `python -m pytest -q`。在 tests/agent_validation 下选取 lab_operations、lab_text_trial、lab_nested、lab_simplification、lab_last_request、lab_read_pages、lab_policy_comparison、lab_large_result、lab_diagnosis 九个文件，74 通过。补测即时精简上轮原文引用匹配与不匹配，2 通过。
- 同一目录的 lab_metering、lab_cost、lab_reply、lab_task_readback、lab_usage、lab_reset 六个文件，21 通过。
- tests/test_task_dispatch.py、tests/test_chapter_one_shot_tasks.py、tests/test_script_processing_tasks.py 和旧回读预算样本合跑，127 通过，8 跳过。预算样本当时尚未补足逐镜清单，1 失败，已在上列归档组复验通过。
- tests/agent_execution、tests/architecture、tests/test_lab_*.py 及 tests/agent_validation 下 lab_archive_readback、lab_inspection、lab_reclaim、lab_safety、lab_activity、lab_mysql_settlement、lab_tool_calls、lab_background、lab_entry_control、lab_revisions、lab_stream、lab_reservations 合跑，656 通过，1 跳过（此组未指定 MySQL），1 失败为同一旧回读预算样本未补归档依据时的结果。上述两次失败分别保留，不以分组补跑代替同版全量验收。
