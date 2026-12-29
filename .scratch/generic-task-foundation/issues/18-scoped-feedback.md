# 18: 本轮执行权与受限反馈

**What to build:** 执行器只取得本轮获准的反馈能力。错误目标、旧领取者和未经授权的状态写入都无法改变已经接收的事实。（S02g.1 用户故事 31、35、37、39、55）

**Blocked by:** 12, 15

**Status:** ready-for-agent

**验收边界**　在 12、15 基础上给定目标和本轮资格，以受限接收方核实动作，不模拟数据库锁或真实接管。

**规格对照**　E-03、G-03

- [ ] 执行器只见必要只读信息、已验证输入、批准使用的资源和可用反馈。不能取得完整 Worker、TaskService、可写任务行、任意会话或外层事务控制。
- [ ] 给定合法资格后，获准反馈只到相应目标。只改变目标、领取轮次或授权范围，受影响动作即被拒绝，接收方无新增效果。
- [ ] 同一执行进程再次领取时，旧资格仍无效。既有合法反馈可重读，不允许先写后拒绝或借反馈终结任务。
- [ ] 未声明的动作、任意字段改写和越权能力均不可用。普通无反馈操作仍可沿原路径返回。

## Comments

- 从 c00e72ee5 开始，合入 1f367e82c 后将反馈声明纳入两端装配检查。E-03、G-03 经 invoke_submission → OperationRegistry.invoke → run_validated 调用，普通操作保持单参数，声明 stage 的执行器额外只见绑定回调。任务侧提供独立轮次和当前资格，每次动作前重核。
- backend/tests/task_operations/test_feedback.py 15 例。先复现失权仍收件、错目标仍调用、非法阶段及两端声明差异放行，再逐项修正。backend 运行 .venv/bin/python -m pytest --noconftest -q tests/task_operations 共 78 例通过，.venv/bin/pylint --persistent=no app/core/contracts/task_operations 10/10。
- 此处依赖可信任务侧提供不复用的轮次与接收方，不模拟并发锁或事务。进度和正文、接续、首次交付分别由 19、20、23 扩展。全量及类型检查留集成版，真实核权与写入原子性留 S02g.2。
