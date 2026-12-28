# 49: 覆盖结论与后续交接

**What to build:** 汇总同版独立验收和修复复验，保留未通过项与后续补证责任。（S01b 用户故事 2、5、7、8、9、90、91、92、94）

**Blocked by:** 44、46、47、48

**Status:** ready-for-agent

**交付批次**　S01b.3 整体覆盖与独立验收。按同一集成版本独立核查，复用仍适用的证据，补验差异和缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。保留历史结论及未验证范围。

- [x] 对照同版清单汇总公共、存量和已合入增量，分列跨进程接收、业务等价、安全、资源、人工检查和开发使用说明的结论。核对每项版本、入口及可复核依据。
- [x] 对关联错误、重复归集、受限内容泄露、观测改变业务或在用关键路径不明等情况保留首败，修复后重验影响范围。未消除不得判相应项通过。
- [x] 逐项区分已核、部分可辨、失败与待验。未具备的入口写明接手方和复核条件，之后随原功能交接单独追加证据，不把缺证记作通过。
- [x] 按开发说明从已有标识复核诊断路径并恢复普通启动。业务和评测不读 Trace，独立验收避开默认测试与 CI。仅交付安全证据和独立结论，保留原规格、历史进度及真实质量未通过状态。

## Comments

### 部分交付

基线 2b45e80eb，集成 566a469bd。前置 44、46、47、48 均已执行，48 第 2 项未通过。逐票统计 Comments 前的验收项共 174 项，01～47 全勾，48 勾 3/4，49 勾 4/4。49 只确认汇总、复核和交接完成。[开发清单](../coverage.md#s01b-部分交付)分列版本、证据、失败与接手条件。保留分诊、历史质量与未验证状态。

- 用 git diff 核对 03064320e 至 3ea104cda 的 backend/app 仅补 submit_analysis_task，3d6650171 改八个应用文件，至 566a469bd 只增 48 记录。对照 46 的首败与 64+5 项定向复验，核查两协议通知隔离、答复上下文更新、流用量、工具任务身份、单候选输出及省略标志。未将旧的工具界面、资源数值或未重跑入口记作修复版实测。
- 协调者在 3d6650171 使用 `python -m pytest -q --tb=line --show-capture=no -x -p no:cacheprovider`，分别追加 `tests/content_limits.py tests/api_phoenix.py::Reception::test_handoff tests/continuity_phoenix.py::Continuity::test_answer tests/api_tracing.py tests/tool_tracing.py`、`tests/output_tracing.py`、`tests/export_failures.py`，11、3、3 项通过。独立验收不替代业务测试。
- 按 42 与 48 同一重放任务号核对两次 POST、一次领取、首错与停止位置。按 43 两个轮次号对照 48 的末次模型输入记录，工具结果需查下一次输入，受限省略和界面未见分别记录。仅复核已有证据，未重新启动界面、查询实例或保存原始内容。
- 本票 566a469bd 的 backend 无业务环境文件，共享 Python，PYTHONPATH 指向本票 backend，禁写字节码，本地 NO_PROXY，已核导入路径。撤销临时端点和 SDK 禁用变量，用临时库与回环合成提供方执行 `python -m tests.simplification_baseline`。首次沙箱拒绝回环绑定，获准后两项通过。API 和 Worker 普通启动并退出，两组均返回 201、201、409，各实收一次，成功与提供方拒绝符合预期。未操作已有 Phoenix 进程或卷。

### 末轮审查修复复验

从 d4ebff078 独立修复至 8ec13a3b2。工作树 backend 无业务环境文件，复用原仓库虚拟环境 Python，导入指向本树，禁写字节码，NO_PROXY 仅本地。临时库、合成材料和回环提供方，按以下结果增补证据，保留 48 人工工具展示未通过，未重开界面。

- 多图未指定主图时原导出缺文件标识。服务层统一选择后，四次合成候选实收，默认首张和指定第二张都与 API 回读主图及独立 OTLP 记录一致。任务、输出、工具、工作流、模型五组字段筛选共用入队路径，前后 AST 对照五组字段元组相同，保留任务身份和工具回执限制。
- 两个并发轮次复用 call_1 时先缺 turn.id，再缺原生工具 output.value。修复后按已有安全标识区分两轮。仅成功返回且通过 approved_prose 的纯中文可展示，真实实验室 inspect_artifact 的原返回、下一次模型输入与提供方实收一致，图片和文件标识未导出。画布混合结构返回只留长度，未见合成受限标记。
- Chat 流 2 和 17 个候选原先均只留末项。按完成顺序保留前 16 项，实收一次，用量只计一次。执行边界检查复现 worker_tracing.py:165 未审调用，正常与无 Span 路径合为同一流入口，未修改架构清单或规则。
- 以 `python -m pytest -q --tb=line --show-capture=no -p no:cacheprovider` 运行 `tests/stream_tracing.py tests/architecture tests/content_limits.py tests/tool_tracing.py tests/delegation_tracing.py tests/lab_tracing.py tests/workflow_tracing.py tests/model_tracing.py tests/output_tracing.py tests/person_tracing.py tests/assistant_tracing.py`，142 通过，1 项旧断言把同轮工具算作模型。按 LLM 类型核对并补原返回与输入对照后，`tests/lab_tracing.py::test_nested_image tests/delegation_background.py tests/test_lab_stream_execution.py` 30 通过。另跑 `tests/test_image_source_assets_api.py` 40 通过，1 跳过，未验证 MySQL 并发。全 app 执行 `python -m pylint --persistent=n app` 得分 10/10。
- `tests/api_phoenix.py::Reception::test_handoff tests/export_failures.py` 4 通过。本地 Phoenix 6006 收到合成跨进程调用，核对 API、Worker 和模型父子关系，导出异常与恢复对照通过。未重测完整资源基线，未将自动化接收认作人工界面证据。
