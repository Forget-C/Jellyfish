# 26: 无模型样本独立复验

**What to build:** 验收人员能分别选择和复查各组公共契约样本，明确哪项工作实际发生、哪一步被拒绝及哪些部分没有执行。（S02g.1 用户故事 57、58）

**Blocked by:** 17, 19, 20, 21, 23, 25

**Status:** ready-for-agent

**验收边界**　汇合 17、19、20、21、23、25 及其前置的无模型样本，沿用 S02a 的选择与复验方式。

**规格对照**　H-01

- [ ] 按统一样本身份保留版本、初态、单项变化、预期与实际、可见内容、接收动作、未进入步骤及复验方式，覆盖全部已交付的公共契约行为。
- [ ] 单选、重复选择、调整顺序及组合选择均可核对同一结果和动作，登记与反馈无跨样本污染。空选、跳过、中断或证据缺失不能计作通过。
- [ ] 区分调用前拒绝、执行中拒绝、执行后输出无效和远端回执未知。按实际接收方逐项确认零执行、被拒动作无效果、无错误交付或无重复提交。
- [ ] 复验从真实公共入口进入，不复制分派规则，不以私有状态、截图、日志或覆盖率代替行为。独立列出尚未由真实 Worker、数据库和业务端证实的范围。

## Comments

- 基于 d3eb43363，H-01 四项按无模型边界完成。backend/tests/task_operations/README.md 列出版本、初态、变化、接收方和未执行项，samples.txt 固定 11 组 135 个节点的身份和逐次断言、拒绝证据数量。复用公共调用，pytest 仅捕获实际断言和拒绝，未改生产路径。空选、未知、跳过、未运行、缺证和中断均不得凭 pytest 通过摘要签收，检查专用入口退出码。
- 首测缺 replay 入口和完整性判定。串联时发现拒绝辅助函数与局部变量同名，改名后清除 21 个失败。异步插件准备期多计 2 条断言，已限于调用期并核对扩展样本 32 条成功断言及 14 次拒绝。backend 下 python -m tests.task_operations.replay all all 为 270 通过，11 组逆序为 135 通过。ordinary 组分别附加 PYTEST_ADDOPTS=--setup-only 和 --assert=plain 均退出 1。python -m pytest --noconftest -q tests/test_task_replay.py tests/task_operations tests/architecture/test_execution_boundaries.py::test_application_execution_boundaries 共 139 通过。
- 未证明真实 Worker、数据库事务、远端服务和业务接入。S11、S12b、S10b 合入后仍须同版复验，历史缺证不变。
