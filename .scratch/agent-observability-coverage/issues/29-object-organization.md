# 29: 逐场提取与统一整理

**What to build:** 从逐场提取和线索补查追到统一整理，区分预演与应用。（S01b 用户故事 16、40、73）

**Blocked by:** 04、09、16

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 以多场合成材料检查线索补查、实际逐场提取和统一整理，核实并行的操作、任务、场次归属，能区分已完成、失败和未启动。
- [x] 对照预演、正式应用、局部拒绝与保留人工决定，按已有整理报告、受控反馈及重读定位未应用的原因。
- [x] 用现行可受理路径验证，已退出则标明替代去向。不得逐成员或逐关系采集、重算差异、重建批次树或重新调用模型判断。

## Comments

- 基线 2b45e80eb，前置 04、09、16 分别核对 84674f7f2、92e5fceb6、44ccbe96e。自 c6a1a3b4a 实测现行草稿 object-batch、任务回执与 cross-scene-objects，升级副本中旧任务的退出检查不代表现行入口退出。范围不含 S02f.2 新入口。
- 无 .env 的独立工作树，临时 SQLite、合成材料、回环提供方，独立 API 和 Worker 进程。三场部分失败再重试共实收七笔，第一次整理只收到成功两场，报告排除失败场，第二次仅重提失败场且原结果不变。最初公开业务检查已通过，OTLP 缺线索任务。补齐后核对提交到任务的父级、同操作归属、逐场 UUID、线程到模型以及失败请求。仅接受 UUID 场次属性，旧短标识由公开任务表对照。
- 五场样本实收七笔。整理请求在途时人工采用第三场，重读确认其保留、前两场未合并、后两场合并。原有报告可定位保护或失效，起初缺预演阶段。现按副本预演及锁内应用分别读取已有总数，未采集逐成员、逐关系数据。应用阶段不证明事务提交，最终以重读为准。
- backend 运行 `python -m pytest -q -x --tb=short tests/object_batch_tracing.py tests/agent_validation/test_auto_organization.py::test_failed_scene_alone_does_not_trigger_organization tests/agent_validation/test_shooting_batch.py::test_parallel_extractions_share_one_operation`，4 项通过。独立业务对照中单场失败、另场成功共三笔，任务列表无统一整理。并行样本阻塞首场直到另一场成功，重送沿用原任务，最终六笔。后续将三场样本改为 UUID 并加强父链检查，独立观测两项复验通过。未做资源对照或 Phoenix 界面验收。
- f95293760 同步 308d718f9，保留 31 与 29 的各自导出字段。运行 `python -m pytest -q -x --tb=short tests/object_batch_tracing.py tests/production_tracing.py`，29 两项（含失败模型状态）与 31 首项通过，选卡样本缺前端依赖，临时复用原库 front/node_modules 后重跑 test_writing 和 test_rewrite 均通过。对本票四个生产文件和 tests/object_batch_tracing.py 执行 `python -m pylint --persistent=n` 为 10/10。
