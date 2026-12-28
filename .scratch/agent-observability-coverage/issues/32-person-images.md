# 32: 外貌候选与定妆照

**What to build:** 区分演员建档、档案照补图、定妆照衍生与换角重制的任务和选用。（S01b 用户故事 76、80、81、84）

**Blocked by:** 02、16

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 从未建档候选生成到选图建演员，区分任务受理、候选返回、建档与档案照补图。重开后按已核标识找回结果。
- [x] 对照现行制作角色的定妆照新建、局改、衍生及换角重制，核实既有参考与实际目标、生成与选用的不同归属。
- [x] 以受控图片提供方实收与原有结果重读证明任务及选用结果。只保留获准的标识、用途和顺序，不恢复旧角色图片入口或收集原件。

## Comments

- 在 3035bb2b1 核对前置 02、16。实现 1b8df8dee，合入 37a976650 后在 3b8f406a1 复验。沿用当前项目外貌候选、演员图片来源建档、档案照追加和制作角色定妆照接口。场次选用另见 33。
- 最初回环图片实收成功却无任务执行记录。接入后私有交接字段一度触发媒体契约 ValidationError，现还原业务输入时剔除。随后分别复现建档、建套生成动作、局改参考、选用记录缺失并补齐。API 与独立 Worker 以原生 OTLP 实收核对候选及补图父级和批次。仅投影既有 UUID、任务类型、固定动作及有序参考用途和文件号，非 UUID 旧身份省略。未追加模型或数据库调用。
- 开关各跑一轮。临时 SQLite、独立 API 与 Worker、临时目录模拟对象存储，回环图片服务按颜色核对合成 PNG。每轮实收五次，分别为候选、补图、新建、局改、重制。新客户端以创建号找回批次和任务并重读原结果，建演员后主图仍为该候选。局改只收到原图且未自动成为主图，明确选主图后衍生复用文件并另建成员。换角重制先收新演员档案照再收原造型参考，新套和原衍生套分属不同实际演员。建档、选图、衍生、换角及准备重制均无额外生成。整批导出不含模拟私有文字、密钥标记、PNG Base64 和数据链接标记。未打开 Phoenix 界面。
- backend 中执行 `python -m pytest -q tests/person_tracing.py tests/api_tracing.py tests/worker_tracing.py tests/model_tracing.py tests/test_look_confirmations.py tests/test_task_worker_access.py tests/test_actor_image_parameters_api.py --tb=short --show-capture=no`，49 项通过，55.74 秒。针对观测、路由、快照与测试文件的 pylint 为 9.97/10，tests/simplification_baseline.py 原有条件复杂度两处和由退出栈管理的子进程一处仍报 R0916、R1732。全量检查由集成统一执行。
- 再同步 34 票 e11a63fda 后在 f9965e37f 保留人物动作和方案交付两组 API 过滤规则。执行 `python -m pytest -q "tests/person_tracing.py::test_person_images[True]" tests/api_tracing.py tests/delivery_tracing.py`，6 项通过，24.50 秒。`python -m pylint app/observability.py` 为 10/10。
