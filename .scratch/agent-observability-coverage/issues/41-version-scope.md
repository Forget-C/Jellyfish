# 41: 集成版入口核对

**What to build:** 固定集成版本核对增量、替代和遗漏入口，补齐同版差异并标明待验。（S01b 用户故事 5、8、89、90、91、94）

**Blocked by:** 40

**Status:** ready-for-agent

**交付批次**　S01b.3 整体覆盖与独立验收。按同一集成版本独立核查，复用仍适用的证据，补验差异和缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。保留历史结论及未验证范围。

- [x] 固定本次集成版本和采集条件，从实际可受理的公共及业务入口重新核对清单，覆盖直接、备用、重试、条件入口及新增或替代路径。
- [x] 对每处差异确认原有接入和证据是否仍适用。有效同版证据复用，补齐实际遗漏、重复回调或下游过滤缺口，以代表场景验证受影响的路径。
- [x] 按合入状态接收 S05b、S09b、S02f 等功能的交接。已退出的保留去向，未具备的指定接手方与复核点。业务已通过但缺少观测实收时仍待验。
- [x] 交付同版范围和可重现条件。后续若有修复，标明新版本与影响，重新核实受影响结论，不混用旧版结果。

## Comments

基线 2b45e80eb，40 交接 afd15f49a，修复后代码 03064320e。[集成版入口复核](../coverage.md#集成版入口复核)补充差异。按 text、studio 路由、直接模型调用、TaskService 受理与重试、Worker 执行及 RequestBatch 过滤核对 P1～7。原实验 variant、candidate_requests 等仍拒绝，正式分析走默认策略，人物图片转档案照与定妆照。S05b b388f1d94、S09b 920030786 均为祖先。S02f 仅基础图，.2 新入口与后续功能按清单增量章节接手。保留 39、40 及各专项限制，未把历史证据升级为新版实收。

在无 .env 的本票 backend，原仓库共享 Python，PYTHONPATH 指向本票 backend，禁写字节码，NO_PROXY 与 no_proxy 为 127.0.0.1,localhost。合成材料、临时 SQLite、回环提供方，默认父采样 DEFAULT_ON，本地 OTLP HTTP 临时端口由 receiver 分别传入 API、Worker。以下为 python -m pytest -q -x --tb=short --show-capture=no 后的参数。

- afd15f49a 首次沙箱拒绝回环绑定，授权后 tests/{model,workflow,scene_look,delivery,person}_tracing.py 共 18 项通过。独立内存核直接调用、候选、Responses 重试与条件合流。回环实收和进程外导出核人物替代、场次补图和交付。修复未改这些任务类型、路由或回调，未发现需重复挂载之处。
- 按手动整理与重试、单场提取、章节分镜、批量分析逐一复用业务样本，四次红灯均在实收和业务断言通过后无法匹配父 HTTP。逐项限定 POST 路由模板，批量分镜与分析避免用末项覆盖身份。仅调观测，未改调用或预算。对象修复后 tests/object_batch_tracing.py tests/api_tracing.py tests/agent_validation/test_cutover_switches.py::test_formal_policy 共 12 项通过。
- 03064320e 执行 tests/chapter_scope_tracing.py::test_chapter_batch tests/storyboard_tracing.py::test_chapter_generation tests/object_batch_tracing.py::test_single_extraction tests/object_batch_tracing.py::test_organization_retry tests/chapter_scope_tracing.py::test_candidate_and_draft，5 项通过，54.76 秒。python -m pylint app/observability.py --persistent=n 通过。未保留原始导出。批量分析 retry 仅核对代码，后续变更由章节负责人复验。故障资源和 Phoenix 另验，界面留 48。
