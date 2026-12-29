# 22: 同一操作的不同目标与成果

**What to build:** 创作者可以同时查清当时生成了什么和现在使用什么，同一项操作在不同合法目标上仅交给各自的接收方。（S02g.1 用户故事 12、13、43、44、45、48）

**Blocked by:** 15

**Status:** ready-for-agent

**验收边界**　沿用 15 的可信输入与确定性业务接收方，核对任务结果与业务成果的读取边界，不写真实业务表。

**规格对照**　B-02、F-03

- [x] 同一操作引用分别指定两个合法业务目标，只有相应接收方取得预期结果。目标和分析范围由业务适配，不在公共分派中新增类型判断。
- [x] 一次性结果可以直接消费。候选、稳定引用、业务交付凭据与当前采用内容分别表达，无须为一次查看复制出独立成果库。
- [x] 用精简候选与当前正文、当次视频原件与当前选片两组资料，后续修改采用值仍能按原含义读取当次结果和文件引用。
- [x] 分辨已交付未采用、已采用后改选、可独立保留和整体目标完成，不能以一个成功状态代替业务判断。

## Comments

- 从 4d8bba4c7 实施 B-02、F-03。TrustedContext.dispatch 与 capture_input 通过 Pydantic 校验上下文提供可信目标，业务模型私有属性保留目标，不进入提交参数。带反馈直接执行时同时核对目标和操作引用。
- backend/tests/task_operations/test_targets.py 先复现执行器收不到目标及跨目标借用反馈未拒绝，再验证画布与资产分别接收原件、选段与全章一次性消费、正文采用后编辑和视频改选。内存接收方分别保留候选、凭据、当前值及整体完成判断。
- backend 下运行 `.venv/bin/python -m pytest --noconftest -q tests/task_operations tests/architecture/test_execution_boundaries.py::test_application_execution_boundaries` 96 项通过，pylint app/core/contracts/task_operations 10/10。全量及类型检查留集成版。未接入真实业务表或执行路径，首次转换与收尾由 23 验证，事务保证待 S02g.2。
