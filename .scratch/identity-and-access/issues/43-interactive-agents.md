# 43: 实验室试验与恢复

**What to build:** 试验、会话恢复、摘要和直接调用逐次核实文件、模型和取材范围。（S02d 用户故事 43、76～81、85）

**Blocked by:** 12、28、40、42

**Status:** ready-for-agent

**交付范围**　E 后台执行。沿用 S02b 受理与恢复，按适用路径复用 S02c 预算与停止规则，Agent 复验按需复用 S02a 开发入口。

**验收边界**　从实验室、聊天和已有非排队试验入口发起合成任务，核对公开回读及本地受控提供方实收。

- [x] 有权用户可继续原会话、读取获准摘要并完成试验。文件、资产和实际使用的模型分别核实，不能只凭会话归属放行。
- [x] 直接调用、恢复、会话压缩和工具反馈后的发送均遵守原用户与范围。另一用户或同用户另一租户不能通过复用会话号取材。
- [x] 在取材后、外发前撤权，核对提供方没有收到新增的受限资料，原会话没有越权消息或结果。已合法生效记录保留。

## Comments

实现 `927c34e27`，合入 41 后于 `a0b153a1e` 联合复验。使用实验室公开入口、真实 Worker、聊天 Agent、隔离 SQLite、回环 HTTP 和受控传输。受控主体由依赖装配提供，未增加请求头或账号功能。

- `tests/test_lab_execution_access.py` 在四轮合法会话后撤销成员资格。修复前压缩使回环实收升至 5 次，修复后返回 403，保持 4 次，恢复资格后重新发起压缩才收到第 5 次。工具指令返回时撤权只收到首次请求，无后续精简调用和回复。
- 受理后、实际发送前令租约过期，由 Worker 按原租户和 `chat_execution.initiator` 恢复。资格有效与失效的回环实收分别为 1 和 0。恢复、暂停答复、工具调用、摘要、旧结果复用和模型发送均受原轮次约束。原聊天租约缺少发起人时不自动恢复，66 需按可信依据核实旧执行。
- 另一成员私有图片在本人试验中由 202 改为 404，回读无新增消息。租户管理员代管他人会话提交媒体试验后降权，实际 Worker 无新增外发。图片视频链、重启接续、历史修订及同号重试回归通过。28 已记录不同成员和租户重用旧会话号的对照证据。
- `tests/services/generation/runtime/test_text_chat_streaming.py` 通过受控 HTTP 传输复现原成员失效后仍发送 Responses 请求，改为持有受理时的租户范围并在实际发送前重核，撤权实收为 0，无文本增量。合法 Chat Completions、Responses、并发判重与部分流恢复通过。
- 运行 `pytest -q tests/test_lab*.py tests/test_experiment*.py tests/services/generation/runtime/test_text_chat_streaming.py tests/test_task_dispatch.py tests/test_asset_task_access.py tests/test_task_worker_access.py`，107 通过、1 跳过。后端 `uv run pylint app` 10.00/10。未进行共享 MySQL、浏览器和真实账号联验。42 本次仅补实验室压缩、工具与文本试验，44 续读、47 在途消耗及 V3 等仍按各票单独判定。
