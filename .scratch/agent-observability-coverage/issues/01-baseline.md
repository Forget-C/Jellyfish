# 01: 存量入口与精简基线

**What to build:** 用精简成功与拒绝跑通独立核对，按在用入口建立覆盖清单。（S01b 用户故事 1、2、5、9、83、90、91、92）

**Blocked by:** None

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。唯一外部前置为 S01a，沿用其第 09 票交接的独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 沿用 S01a 第 09 票的独立入口，在合成精简成功、拒绝、同号重送和冲突中核实任务身份、请求内容、次数和公开结果。关闭观测时仍能独立判定。
- [x] 对照已有 Phoenix 接收与 S02e.7 本地 OTLP 记录，说明各自的版本、可证明的调用与看不到的字段。选一条现有未覆盖入口留作补齐前对照。
- [x] 从集成版可受理入口反查七类公共范围和十一类存量业务，列明直接、备用、交互、后台和已退出路径。逐行写明要辨认的区别、场景、负责人和复核点。
- [x] 用同一份开发清单分别记录接入归属和证据强度。仅保留安全复现条件与证据引用，不保存原始追踪或增加运行时注册。

## Comments

在 2b45e80eb 上复核[开发覆盖清单](../coverage.md)。临时 SQLite、独立 API 与 Worker、合成精简和本机回环提供方，使用 Python 3.12，清空继承环境。未读取实际数据、接触外部模型或核对界面。

- 默认关闭时两个独立用例首先失败于旧的空用量断言。按[现行拒绝映射](../../../backend/app/services/llm/task_dispatch.py)、[精简实收](../../../backend/tests/agent_validation/simplification_dispatch.py)和[中断对照](../../../backend/tests/agent_validation/simplification_interruptions.py)复核。成功与拒绝均仅一笔，公开结果已含阶段和计划。更新独立断言，保留请求内容摘要、任务身份、次数、终态和结果核对。
- 开关对照首败为 72 与 68 毫秒。仅排除用量总计、精简阶段及计划的耗时，沿用其余字段全量对照。在 backend 执行 `python -m unittest tests.simplification_baseline tests.api_phoenix.Reception.test_handoff tests.api_phoenix.Reception.test_usage`，4 项通过，101.268 秒。Phoenix 仅通过独立查询验证接收，历史版本与本版证据分列。
- 正式章缺口由路由及导出条件确认，02 复查跨进程实收。故障脚本 export_failures.py 仍按旧拒绝次数与错误码判断，交故障对照票复验。本次未更改业务、默认收集或历史结论。
