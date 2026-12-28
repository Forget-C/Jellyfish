# 19: 公共能力交付

**What to build:** 核对七类公共覆盖，交付可复现的调试说明、限制及接手清单。（S01b 用户故事 1、4、5、8、83、88、90、92、94）

**Blocked by:** 04、06、07、10、11、12、13、15、16、17、18

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 按七类公共范围回查已有入口，复用有效证据并补测跨边界差异。至少能独立复现后台任务、直接或流式轮次、工具循环与确定性流程。
- [x] 核对每组如何按已有标识检索、哪些字段可见、哪些仍受限，列出关闭与故障对照。安全信息遗漏、重复归集或错误归属保留首败并修复复验。
- [x] 交付启停、查旧回执、识别首个失败、恢复普通启动的说明和清单。逐项区分内存导出与实际接收，标记专项缺口和负责人。
- [x] 从独立入口执行，不把观测断言加入默认测试、业务评测或 CI。此批无需等待尚未实现的业务路径，首次界面人工核对留至 S01b.3。

## Comments

基线 2b45e80eb，集成 37a976650，HTTP 筛选重构 54450b390。见[七类公共入口及复现步骤](../coverage.md#七类公共入口)。先用共享 Python 在无业务 .env 的本票 backend 确认导入路径。只用临时库、合成材料、回环提供方及独立接收端。

- 首败为 `python -m pylint app/observability.py` 报 RequestBatch.on_end R0911（7/6）。将 HTTP 客户端与路由分支整体移出，保留各来源优先级及白名单，复跑 10/10。未改业务逻辑。
- P1 执行 `python -m unittest tests.api_phoenix.Reception.test_handoff tests.continuity_phoenix.Continuity.test_cancel` 两项通过。开关前后精简结果一致，重送同任务，异稿冲突，成功各实收一次。Phoenix 接口核对 API 结束后 Worker 领取及线程、模型、HTTP 父级，120/30/150 仅一份。排队取消即时生效，提供方零实收，取消记录关联原任务且未带原因。交错、重试与草稿另见 04、05。
- P6 执行 `python -m pytest -q tests/agent_validation/test_cutover_switches.py::test_formal_policy -x --tb=short` 四组通过，旧字段 422，合规请求各执行成功且实收一次。此项仅验证业务边界。
- 复用 17 在 bb57aa5c0 上的故障矩阵与单机开销记录，本票未重跑故障注入。18 的新增入口交接仍有效。拍摄、人物替代、重连及审批专项按清单分工，同版全量检查由集成执行。未打开 Phoenix 界面，首次人工核对归 48。未更改默认测试、业务评测或 CI。
- P2～P5、P7 及 API、Worker 在 54450b390 的代码上执行 `python -m pytest -q tests/*_tracing.py tests/delegation_background.py -x --tb=short`，81 项通过，376.27 秒。内存核对安全字段、缺失与零用量、流式停因、工具反馈、技能与专业委派、确定性分支及恢复。独立回环 OTLP 对照正式章输出与采用、接管、实验室任务先回复后执行，按实收核对实际调用，未见新增泄漏、重复计量或串轮。未运行真实模型和媒体。
- 同步 e11a63fda 时，34 已通过拆出 API 筛选消除同一 R0911。冲突处完整保留集成版，未叠加本票重构。3d7e8a938 上 `python -m pylint app/observability.py` 10/10，`python -m pytest -q tests/api_tracing.py tests/worker_tracing.py tests/delivery_tracing.py tests/delegation_background.py -x --tb=short` 8 项通过，含交付回执查询、重送、回滚和独立后台交接。此版未重跑 Phoenix。
- 再同步 687571bae，`git diff --stat f9965e37f HEAD -- backend` 为空。复用 32 同版人物、API 与交付联合复验 6 项及 app/observability.py pylint 10/10。人物替代按该票合成图片回环及临时存储范围判断。
