# 16: 原始意图与输入快照

**What to build:** 编辑能分别核实最初提出的要求、受理时实际采用的参数以及后来获准补充的决定，原始依据始终可追溯。（S02g.1 用户故事 27、28、29）

**Blocked by:** 15

**Status:** ready-for-agent

**验收边界**　通过 15 的有效提交输入对照原始业务意图和任务输入快照，只验证可交接数据。

**规格对照**　D-03

- [ ] 对照相同原意图和不同服务端解析参数，以及参数相近而原意图不同的请求。可分别取得判重依据与实际执行参数，不能混为同一个值。
- [ ] 固定目标修订、适用文件引用、使用位置及输入序号。提交方修改原始嵌套资料、正文或同名文件后，已固定输入与文件位置保持不变。
- [ ] 仅允许针对原等待范围的补充，保留原值与补充来源。越界补充不能替换提交时依据或扩大原授权。
- [ ] 从公共调用结果及接收方可观察到实际传入的快照，与原请求分别核对，不依赖内部存储形式。

## Comments

- 从 9c29c559f 开始，da5525dcc 实施 D-03。见 backend/app/core/contracts/task_operations/snapshot.py 和 backend/tests/task_operations/test_snapshot.py。capture_input 复用 15 校验，在可信范围内分开对照请求标识、原始载荷、解析后含默认值的执行参数。文件按稳定标识、位置及序号固定。同位置同序号冲突拒绝。业务给定等待项、许可选项和已核实来源，补充单独保留，不改原参数与授权。
- 首轮架构检查发现 15 的 submission.py:88 和新增快照使用 invoke 触发 unreviewed call。统一经可信引用 lookup 与 run_validated 交接，未更改检查或豁免。合入 1f367e82c 后在 backend 运行 .venv/bin/python -m pytest --noconftest -q tests/task_operations tests/architecture/test_execution_boundaries.py 共 149 例通过，.venv/bin/pylint app/core/contracts/task_operations 10/10。
- 只验证单次数据交接，使用可按原版本 JSON 往返的业务模型。真实等待时效、授权、文件保护及持久化防重未接入，全量及类型检查待集成版。
- 追加同步 9a5c4d004（18），保留反馈的可信上下文与请求标识检查。上述 pytest 复验 164 例通过，pylint 10/10。
