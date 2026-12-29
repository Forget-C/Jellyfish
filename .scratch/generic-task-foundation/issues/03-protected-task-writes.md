# 03: 任务写入与合法读取

**What to build:** 维护者能发现绕过任务服务改动任务记录的新增路径，同时保留任务列表、历史查询及旧结构解释。（S02g.1 用户故事 49、52、53、54、59）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　复用常规任务写入和 Worker 生命周期架构检查，分别核对现行应用与成对的合法、违规示例。

**规格对照**　G-02

- [ ] 直接构造任务、修改状态或进展、批量更新和删除任务的未授权示例均能定位到实际写入方，包含任务服务之外的 Worker 或业务调用。
- [ ] 用别名、间接调用或动态取得写入能力的反例复核同一约束。明确静态检查无法证明的部分及人工核查依据，不能据未命中直接判定通过。
- [ ] 合法的只读查询、展示投影、历史修订按原列读取以及任务服务受保护写入均能保留，不用简单禁词替代行为判定。
- [ ] 分别记录存量问题、待复现疑点和新增违规。原有保护持续有效，不为通过新增宽泛例外，也不在本票迁移旧业务。

## Comments

### S02g.1 G-02 已完成（固定基线 be7f84d9e）

- 保留原有全应用构造、更新、删除、画布和三处 Worker 生命周期检查。新增同文件 task_writes 对照测试。按文件、行、写入对象逐条复核 backend/tests/architecture/task_write_sites.txt，移动位置也会触发复核，不能直接重新生成后放行。
- 存量 46 个候选点。39 处涉及任务或其模型，包括 models/task.py 的双列 setter、observability.py 两处追踪快照、scripts/detach_execution_step.py 的维护写入、task_events.py 的事务内游标，以及章节、实验室和导演服务直接更新进展、租户、结果与快照。后续需收口业务直接写入，不能据此推定每处都是越权事务。另 7 处 generation_canvas/assistant*.py 属 CanvasAssistantTurn，同名进展列另表存储（例如 assistant_execution.py:634 取行、645 结算）。
- 合法读取对照见 services/task_queries.py:35 起列表投影、task_sources.py:106 旧列 pending、one_shot_tasks.py:208 进度查询和 models/task.py:75 起旧列回退。dev.py:46 动态取值用于展示。TaskService 保持原保护范围。
- 新增违规样例包括模型重导出、赋值别名、ORM 批改、动态 getattr 取得删除或更新、setattr 及下标写入，均定位到调用行。现行应用未见超出上述清单的新命中。
- 待复现疑点包括原地修改 JSON 的持久化效果、跨模块传递未标注对象、运行时拼接方法名及原生 SQL。静态扫描只跟踪局部常见写法，不能证明这些路径安全。复查时从 Task 导入、get/select 和任务回调追到实际赋值、动态参数及事务持有者，结合 rg 搜索 execution_state、execution_progress、input_snapshot、setattr、getattr 和 SQL 写入。未启动真实业务。并行分支待联合复验。
- 红绿验证覆盖直接写入、间接写入、候选清单、未标注断点和重导出。backend 下 .venv/bin/python -m pytest --noconftest -q tests/architecture 共 87 项通过。
