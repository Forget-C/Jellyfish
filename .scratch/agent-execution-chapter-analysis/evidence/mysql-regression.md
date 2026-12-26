# S02e.3 MySQL 回归补验

基线 fddfc9a16。沿用既有章内任务提交、Worker、结果查询及划分 / 批量提取公开路径，仅修正两处测试输入。

使用本机 MySQL 8.0.39 临时容器，数据目录 tmpfs，127.0.0.1:33734，独立库 jellyfish_check_normal_suite。清空继承环境并指定临时 HOME、TMPDIR、已有虚拟环境 PATH 与 JELLYFISH_TEST_MYSQL_URL 后，在 backend 运行

```sh
python -m tests.isolated_mysql migrate
python -m tests.isolated_mysql seed
python -m tests.isolated_mysql pytest -q tests/test_task_dispatch.py::test_identity_correction_checks_each_round tests/test_chapter_canvas_mysql.py::test_parallel_extraction_reserves_operation_budget -m 'integration or not integration' --tb=short
```

- 修改前追加 `-k mysql`，1 通过、3 失败、3 未选。身份补查的第二、三例复用首例请求号，跨章触发 409。按每例独立的模型 ID 区分请求后，MySQL 三例均通过。回环实收分别为 1、2、3 次，撤权后恢复仍不重发，正常完成两轮修正。
- 划分仅收到一次补查，任务结果为 directing_output_invalid（原文分析输出完整性不明）。受控模型完整回复补齐 finish_reason=stop 后，两场并行提取、接管重放共用四次请求预算，整理触限，另一份划分重复提交返回同一任务，实收补查和划分各一次，候选为“相遇”。
- 同库执行上列测试命令，含三例 SQLite，共 7 通过。未修改生产逻辑、竞争时序和断言。仅定向复验，未覆盖全量套件、真实供应商或真实多账号。
