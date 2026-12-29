# 12: 反馈、预算与停止原因

**What to build:** 用工具修正和限制对照解释为何继续、完成、停滞或受阻。（S01b 用户故事 49、50、51、52、53、60）

**Blocked by:** 09

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 以工具查证、业务拒绝、修正再核和满足目标即停的实际工作为例，能指出哪些反馈进入下一步。工具成功与模型结束不能单独表示目标完成。
- [x] 对照任务上限、操作累计、必要预留、委派可用范围和仍有额度但无合法动作。仅采用现有执行规则已得出的限制和反馈。
- [x] 区分目标达成、探索停滞、触限、待核与无合法动作。只有已有结果不能分辨时才在所属 Span 补真实命中的停因，局部停因不冒充整体结论。
- [x] 核实调用、修正、停止位置和业务结果与关闭时相同。无新增循环编号、预算复算、额外模型确认或诊断用补查。

## Comments

从 92e5fceb6 起步，按协调者指示同步 f6cbb13eb 的同步工具修复，并在 1ea44c9a9 复验。仅用合成材料、临时 SQLite、回环提供方及本地 OTLP。共享规则另用确定性接收方和独立原生内存导出。Python 3.12 清空继承环境，PYTHONPATH 指向本票 backend。

- 流程原先无法从相同空回执区分完成和探索停滞。沿用现有入口回调，在图求值之后的交付裁决记录实际返回的 goal_met、no_progress 等白名单原因。相同 saved 回执也能区分 received 待核和 unresolved 未决。后者本身不代表没有合法动作。
- 初次 exhausted 未说明受限层，委派层也曾遗漏。现从本次决策已有的 checks 区分任务上限、操作累计、必要预留 protected、占用待核 verify 和二层委派请求不足，受阻样本均未向接收方交付。没有重算余额或导出委派人。
- 正式剧情事实样本先关闭再开启。最初开启时同步工具抛出 NotImplementedError，3 次工具及 1 次修正都未运行。同步 05 修复后业务恢复，但导出仍缺三次反馈标识。现保留固定名称与获准调用标识，按实际顺序对照 search_source、submit_facts、search_source 和下次模型输入。两次查询用了相同标识，不能仅凭编号辨认。导出省略结构化反馈正文，具体匹配位置、端点拒绝、修正与独立复核由受控提供方实收及正式重读证明。
- 分类和身份各自先行。仅计剧情事实，短稿用收紧至 7 次的任务额度，5 次完成。全文按默认 8 次，6 次后已有部分采用，首句补交，仍有未决。已有业务回执给出 missing_linked_counterevidence、可选动作空和任务余额 2，不能由模型结束或工具成功推出完成。两组各 3 次工具、1 次修正，开关对照一致。此处没有把局部专业依据另写成整体停因。完整历史条件及触限对照留给 23，未做 Phoenix 界面验收。
- backend 执行 `python -m pytest -q tests/decision_tracing.py -x --tb=short tests/workflow_tracing.py tests/workflow_recovery_tracing.py tests/standard_workflows tests/architecture/test_execution_boundaries.py tests/feedback_tracing.py tests/model_tracing.py tests/tool_tracing.py`，490 项通过。定向 `python -m pylint --persistent=no app/observability.py app/standard_workflows/carriers.py app/workflow_tracing.py app/model_inputs.py tests/feedback_tracing.py tests/decision_tracing.py` 9.99/10，仍有既有 RequestBatch.on_end 返回数 7/6 的 R0911，已告知集成者。本票仅为该方法增加三个白名单键。同步 0a369fd3f 仅涉及 05 的中断夹具、独立验收和票据，本票未选择中断路径，复用上述检查。
