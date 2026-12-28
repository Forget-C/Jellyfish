# 42: 同版失败与跨进程接收

**What to build:** 在真实进程和 Phoenix 中复核第 80 票与 F637 两组诊断。（S01b 用户故事 11、12、22、63、64、65、92）

**Blocked by:** 41

**Status:** ready-for-agent

**交付批次**　S01b.3 整体覆盖与独立验收。按同一集成版本独立核查，复用仍适用的证据，补验差异和缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。保留历史结论及未验证范围。

- [x] 沿合成章节公开任务经隔离库、独立 API、实际 Worker 与本地受控提供方，核对 Phoenix 的真实接收、父子上下文和跨 Trace 业务检索。临时接收器与内存导出不能抵算。
- [x] 在该版分别核实第 80 票的解析、结构错误及原文定位未进入，F637 的修正、复核、已采用范围、剩余额度与实际停因。使用等价新契约时说明差异。
- [x] 按各自回执、提供方实收和正式重读独立核实业务。对每个问题指出首次偏离、仅独立复核能证明的内容及尚不可知处，保留真实质量原判。
- [x] 发现同版传播或诊断缺陷后，修复并以原条件复验受影响场景。留存安全检索步骤，首次人工界面检查统一交第 48 票。

## Comments

41 已合入 86f69f899。基线 2b45e80eb，本票运行于 fc144eb91，backend/app 与 03064320e 一致。复用 22、23、39 的公开业务样本，无新增产品红灯。未改业务、采集和常规测试。

### 复验条件与检索

在无 .env 的 backend，以原仓库共享 Python、当前目录 PYTHONPATH、禁写字节码、回环 NO_PROXY 和 no_proxy 运行一次性驱动。独立临时 SQLite、API、实际 Worker、回环提供方。两个进程均用 OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:6006/v1/traces，默认采样。默认 Compose 启动遇端口占用，清理这次未启动的空实例，复用已核实的 jellyfish-s01b-2b45 Phoenix 23.0.0。无界面操作。

1. 在 tests.agent_validation.controlled 和 test_fact_batches 的 workload 调用处同时传入 api_env 和合并原选项的 worker_env。先运行 controlled.analyze(inputs(False), compound())，再运行 test_single_chapter_lookup.test_formal_source_endpoint_repair(cap, short)，依次取 (None, False)、(None, True)、(3, False)。另起空库在首读受理后用原 request_id 和原参数再 POST 一次。命令为共享 Python 执行临时 /private/tmp/s01b42.py reading、同脚本 full short cap，最后加入重放再执行 reading。临时脚本不随仓库发布。
2. 用 GET /v1/projects/jellyfish/spans?limit=1000 按 next_cursor 翻页，按 attributes 中 task.id 精确匹配下列任务。逐一核对 task.execute 与 POST /api/v1/studio/chapters/{chapter_id}/analysis/tasks 的 trace_id 一致、parent_id 等于受理 span_id，再按 trace_id 查下游。仅在内存处理。首次人工界面检查交 48，优先用重放组及全文组，按 2026-12-28 21:38～21:41（UTC+8）查。样本受本地保留期限制。

### 80 对照

首次 b3592bcb8db645828846c4a7ffed1479。重放组 2061d37492c84f2780c14df25423e2a9 两个受理回执同号，查得两个 POST 分属 9b7198、122e15 前缀的 Trace，执行父节点属前者。每组实收一次，HTTP 200、stop，返回可解析且等于 compound。任务 failed、directing_output_invalid，无分类或事件交付，正式重读理解、未保存标志、分类及人工决定均未变。

在 chapter.read 所在链检查 output.validate。Reading 首错 classifications.1.events.0 value_error，同批 classifications.1.references_note 多余和 classifications.3.events.0 value_error。按 22 的实际控制流，构造失败无法进入定位。相同响应事后严格 Reading 复核也是三错，逐关系 problems 才能拆出第二段缺来源、缺目标、两端皆缺及第四段缺目标。线上每事件首错停止，未验证若通过结构能否定位。此为空白章节首读，已有成果重分析的 EventReading 差异及另换输入的定位对照沿用 22。历史 80 首轮失败，余两轮与 81～84 未验证。

### F637 对照

各自独立起步，分类、身份各一次另计。三组均由实际下一笔请求核对查询、提交、再查。首次偏离是事件 8 的来源端点 19 不匹配。首轮已见全文，重新定位 11 没有新原文。各组工具 3 次、修正 1 次。实收与回执预算一致。

- 短稿 b639b02533284ae2ad080b737049c589 用 5/8，盲审后成功，两段 [0,8)、[8,22) 与归属采用，facts.goal=complete。沿用 return-3 中断恢复，Phoenix 只查到末两笔 model.invoke，前三笔不作接收通过，无法据此确定丢失环节。
- 全文 7722f04475724a08a56592c2b5cb26c4 用 6/8，Phoenix 可查六次 model.invoke。第 4 次修正后，第 5 次补首句，第 6 次独立盲审只带复核对象和原文依据，无候选、关系或缺口提示。补交及盲审前正式理解均未变。成功并采用 [0,8)、[8,22)、[22,34)、[34,46) 与归属。两组成功重读事件、关系与结果相同，身份未变，保留拥有与交接。全文 task.execute 同时显示 applied、incomplete、missing_linked_counterevidence、ownership_action=false。回执 [27,33) 仍缺关联反证，动作为空，余两次也不能继续，章节未完整。盲审不能证明误认已经消除。
- 全文限三次 c40acd3e5ec44d1891c6cf4045dbae7f 只到再查，失败且重读无事件或关系，facts.stop=task_requests_exhausted。

全文 tool.request 可查名称、调用标识、结局及长度，未展示参数结果正文，48 另用许可工具样本。未保存原始追踪。保留 39 真实质量原判，F637 全文仅部分达成，完整事实与跨业务全程仍受阻。
