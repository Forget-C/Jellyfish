# 02: 请求受理与后台领取

**What to build:** 从精简扩到另一类实际任务，跨进程查到受理、领取和线程执行。（S01b 用户故事 4、10、11、12、13、14、21）

**Blocked by:** 01

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 对照原文精简和一条已有非精简后台任务，从真实 FastAPI 请求追到独立 Worker 领取与线程内实际工作。用隔离库让 API 先结束，再核对 Phoenix 实收及父子上下文。
- [x] 仅沿已有私有交接能力传递最小可选上下文。无效或缺失时任务仍可运行，允许新 Trace。已有任务和操作标识只作检索属性，不生成 Trace ID。
- [x] 核对入口调用与导出过滤实际匹配。原有 HTTP 采集限制保持有效，追踪信息不进入公开投影、提示词、业务去重、权限及计量。
- [x] 从公开回执和受控实收确认开关前后任务数、结果、请求及实际用量不变。无可信排队时间时不填造耗时。

## Comments

基于 a2b7add37，实现在 70b6cdbaf，同步 bbf9c5735 后在 3bdad0232 复核。Python 3.12、无业务 .env、临时 SQLite、独立 FastAPI 和 Worker，仅使用合成材料与本地回环提供方。请求返回并重送后才启动 Worker，Phoenix 仅查接收接口，界面留给 48。

- 正式章首次实收一笔、API Span 为零。补齐正式章路由、目标及线程范围。原生导出起初缺 operation.id，现仅取已有的 32 位小写十六进制 operation_root。沿用私有 traceparent，重送不换父。领取后使用业务加载的任务，移除追踪分支的重复查询，不估算排队时间。
- 正式章使用精简格式的合成回复触发 directing_output_invalid。两组均同号重送返回原任务，实收一次，实际输入 120、输出 30。实测预算秒数会改变系统提示和输入字节预估，对照请求摘要时仅归一化系统提示的浮点 seconds，对照结果时排除动态 budget 和用量耗时，单独核对实际用量、错误及其余结果。公开回执和模型请求体均未出现交接字段。精简另验成功和无上下文、损坏上下文新根。
- 早期运行出现 API 启动超时，重跑通过。分批接收时首次查询可能仅有 Worker 数据，改为等待同一链路的入口与线程后再查父子关系。在 backend 执行 `python -m pytest -q tests/test_task_worker_access.py` 20 项通过，合并后 `python -m pytest -q tests/api_tracing.py tests/worker_tracing.py tests/model_tracing.py` 11 项通过。保留原 HTTP 过滤、父采样和线程隔离核查。
- 合并后 `python -m unittest tests.chapter_handoff tests.api_phoenix.Reception.test_handoff tests.api_phoenix.Reception.test_legacy_handoff` 3 项通过，56.629 秒。Phoenix 对应父子关系和请求结束先于后台执行均已核对。
