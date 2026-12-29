# 16: 解析、校验与采用

**What to build:** 用同一入口的成功与拒绝定位首个失败，分清返回、候选和写入。（S01b 用户故事 22、29、49、63、84、85）

**Blocked by:** 03

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 以同一在用入口对照受控成功、响应可解析但结构拒绝、校验通过但依据变化未采用。分别辨认传输、返回、首个拒绝和正式生效。
- [x] 在原始错误可见处保留获准的类型、位置、原因和已有错误数。技术状态与业务结果分开，不给未执行步骤补造耗时或将已处理错误复制到所有祖先。
- [x] 以相同输出的独立复核和公开重读校对诊断。不得新增校验、错误解析器、逐字段 Span 或改变用户提示。
- [x] 含模拟受限值的错误、事件、堆栈和元数据不得泄露。说明安全省略后的定位范围，仍可安全取得却缺失的信息应补齐。

## Comments

在 4c44af747 上按正式章 classification 的同一公开入口逐项复现，实施 0da8b5052 后同步 3a69f25b1，在 3251ce729 联验。Python 3.12 隔离环境，无业务 .env，临时 SQLite，真实 API 和 Worker，受控回环提供方，随机本地端口独立接收 Worker OTLP。未使用 Phoenix 界面。

- 首次成功写入却无校验记录。接入后，实收原文一次，HTTP 200、正常结束，独立复核分类与章节重读一致。原有 model_validate_json 合并解析和结构校验，output.validate 只记录这一段，valid 仅说明通过该契约。提交完成后 task.execute 记录 applied。
- 同入口改用合法 JSON 与无效分类，初次仅有校验记录而无拒绝结果。补齐后模型正常结束，公开任务仍为 directing_output_invalid，章节无分类。相同输出独立复核与观测均为两项错误，首项 classifications.0.category 的 literal_error。未记录采用，也未把拒绝标作模型或任务技术异常。
- 提供方收到请求后通过 API 改动原文，再返回与成功样本相同的候选。首次只能识别未采用，补齐后可区分依据核对分支的 basis_changed 和提交后的 not_applied。任务成功，章节保留新稿且无旧分类。
- app.output_tracing.validation 仅接收静态契约名和允许字段。保留 Pydantic 内置原因、已有总数和首项安全路径（最多 12 节，动态键前截止），省略输入、动态键、错误消息、上下文及栈，模拟受限值未出现在整批 OTLP 中。adoption_blocked 只传固定原因码，adoption 读取已有布尔结果。本票不推断其他专项覆盖。
- backend 中执行 `python -m pytest -q tests/output_tracing.py --tb=short -x tests/worker_tracing.py tests/model_tracing.py tests/workflow_recovery_tracing.py`，13 项通过。修正测试中动态生成的 protobuf 类型和实收列表的静态检查提示后，`python -m pylint app/output_tracing.py app/observability.py app/task_worker.py app/services/chapters/analysis.py tests/output_tracing.py` 为 10/10。
