# 71: V2 共享库交错

**What to build:** 逐表核对读写覆盖，双会话验证锁、批量、判重、回滚和重读。（S02d 用户故事 6、15、16、58、64～67、70、75、135～139）

**Blocked by:** 69

**Status:** ready-for-agent

**交付范围**　G 集成。

**验收边界**　V2 用共享隔离 MySQL，经公开业务操作及必要的真实数据访问契约，使用独立会话同步交错。

- [x] 逐表核实集成版本的直接、继承和部署归属，覆盖直查、刷新、关系、别名、外连接、子查询、聚合、加锁及分页。统计与已知可见集合一致。
- [x] 交错同号、同名、同用户不同租户、重挂父级、同事务多端关联、批量写删、级联及重建。合法操作成功，越界读写、关联和统计泄露均为零。
- [x] 在模板切换、请求受理、条件领取及章节保存处分别观察等待、回滚、重读和回执，确认业务依据与结果原子生效、重复受理为零。
- [x] 证明同一服务可在两种范围并行运行，连接复用不串范围，业务查询无需手工加租户条件。记录实际执行的查询族和缺口。

## Comments

V2 在 `d33b54dd0` 验证，新增两个回归用例，不改生产实现。使用本轮独占 MySQL 8.0.39，READ COMMITTED，仅监听回环。主样本库和 Worker 样本库各自都由多个租户共享，分开运行是为了避免调度器领取其他用例遗留的排队任务。存储指向独立 MinIO，模型只使用本机受控提供方。使用专用 JELLYFISH_TEST_MYSQL_URL，经 `uv run --no-sync python -m tests.isolated_mysql migrate` 升至 `69ad3f92bc11`，主样本库另跑 seed。首次 MySQL 尚在启动时握手失败，待可用后重试成功。

- **逐表核对。** 对照 [01 表清单](../evidence/01-tables.md)、`tenant_models` 声明与 MySQL information_schema。14 根和 2 特殊表直存非空 tenant_id，66 张继承表沿非空实际外键逐级到根，82 条链均与 01 一致。实际表集仅另有部署迁移版本 alembic_version。结构对比核对复合外键、主键、索引、非空及默认值。用同一容量 1、无溢出的连接池顺次绑定 Tenant、tenant、default、无资料租户，逐一对 82 个模型做受限 count 与首两行查询，核对返回长度与计数。各有 24、16、15、0 张非空表。不是每张表都有非空样本，未声称每种模型都遍历全部读写组合。
- **查询、写入与并发。** 主库经 `tests.isolated_mysql pytest -q tests/test_tenant_*.py tests/test_chapter_save_mysql.py tests/services/test_task_mysql.py` 首轮 44 项通过（含一项独立 SQLite 重复初始化）。同名同用户、仅大小写不同租户交错，业务查询不传租户谓词。直查与加锁不见外租户，换属后 refresh 失败。三条章节样本只见本租户两条，别名分页各一条，聚合为 2；外连接不挂外租户，预取关系、存在性及子查询一致。重挂、跨端引用、画布 JSON 媒体、批量变更、关联删除和破损级联均按可见集或整笔拒绝。条件领取在前事务回滚后成功，旧 Worker 和过期版本条件各影响零行。制作请求与章节保存的回执插入失败后结果和回执一并回滚，重试并发只受理一次；不同租户同号可并行提交，同租户异人不可领回执。
- **新增交错。** `test_template_replacement_waits_for_rollback` 与 `test_story_visibility_mysql.py`、`test_story_concurrency_mysql.py` 共 8 项通过。同租户切换默认模板时后到者等待，先到者回滚，重读原始模板已取消默认、后到者唯一默认、放弃项不存在。另租户切换可在持锁期间完成。图谱检索、路径、邻居、游标和变更撤销核对可见集。65 补验 `test_recreated_chapter_rejects_waiting_save_from_previous_instance` 单跑通过。两台客户端同号同标题同正文重建章节，在 MySQL 行锁上确认旧保存排在新保存前，放锁后旧请求 409，新保存成功，旧建章与迟到保存均无可领回执，重读只保留新章及新续写两条历史。
- **任务并行。** Worker 库经 `tests.isolated_mysql pytest -q tests/test_task_worker_access.py tests/test_task_admission.py` 25 项通过。两个租户同一用户并行执行，任务、所选模型及回执不串用；重启时一方成员失效，另一方仅实收一次。原事务中断后重提新任务，同号再提取得同一回执，异人或输入不符均拒绝。默认绑定独立 Worker 进程也只外发一次。这里核实默认身份和隔离受控主体，未验证真实账号或并行 S06d 专项。
