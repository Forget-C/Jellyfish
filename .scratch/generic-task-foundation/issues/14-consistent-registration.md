# 14: API 与 Worker 同源装配

**What to build:** 应用维护者能在接入前发现 API 可接受的引用与 Worker 可执行的定义是否一致，同时允许两端使用不同的本地依赖。（S02g.1 用户故事 17、18、19、24）

**Blocked by:** 12, 13

**Status:** ready-for-agent

**验收边界**　使用 12、13 的操作声明分别装配两种角色，配合只读核查。不启动或切换真实 API 和 Worker。

**规格对照**　C-01、C-02

- [x] 同一组显式业务声明按不同顺序装配，两端公开可查的操作标识、版本、必需能力和支持动作一致，允许各自依赖不同。
- [x] 分别引入重复登记、遗漏操作、版本错位或必要能力差异，指出出错引用和缺口，不用不完整装配继续调用，不泄露私有输入。
- [x] 装配完成后使用方不能改写登记。一次查询、失败装配或调用中的修改尝试不会改变另一调用的分派结果。
- [x] 分列新契约双端对照与当前应用已有差异。禁止将验收清单、审批数据或独立样本当作运行时登记来源。

## Comments

- C-01、C-02 完成。由应用将同源业务声明和两端依赖传给 `OperationRegistry.assemble_pair`。核对引用、动作、必需动作、资源及调用、返回、提供方方式，仅成功时给出两份只读登记。对照不依赖验收清单、样本文件或审批数据。先复现无成对装配入口、8 例漏检及不可调用执行器漏检，再验证不同顺序、本地实现及调用中修改尝试。
- 现行差异另列。be7f84d9e 的 `backend/app/services/task_service.py:65-68` 用显式种类及 OneShot 键集合，不含版本。Worker 在 `backend/app/task_worker.py:828-841` 仍有目标分派及快照版本查找。两端均未切换。
- 从 backend 运行 `.venv/bin/python -m pytest --noconftest -q tests/task_operations tests/architecture/test_execution_boundaries.py`，同步前 118 通过。合入 15 后 142 通过、1 失败，单独复现 submission.py:88 unreviewed call，交集成修复。公共包 Pylint 10/10。全量、类型检查及并行分支联合复验待集成。
