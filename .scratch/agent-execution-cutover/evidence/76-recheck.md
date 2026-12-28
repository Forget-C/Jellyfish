# M-07 换片与事务断连联合复验

保留[原验证](76.md)。基线 e52b3b735，[画布审批回归](../../../backend/tests/agent_validation/test_mysql_canvas_groups.py)在同一镜头起始帧位置从红图切换至蓝图。两张均为本次上传的合成外部原件，按文件 ID 独立下载逐字节比对。未使用生成运行或真实媒体。

| 第二组断点 | 先持锁 | 画布前缀 | 决定前缀 | 原片 → 新片前缀 |
| --- | --- | --- | --- | --- |
| 画布写入后 | 审批 | 3095cb56 | 94c15560 | d46de1f2 → 8c456111 |
| 画布写入后 | 换片 | ed000653 | 6aec2b7b | d38ad21f → 49afffe7 |
| 回执写入后 | 审批 | 91aa6bec | 9f94b56b | 7eac742a → 76c41750 |
| 回执写入后 | 换片 | 6ec55a2b | c91da738 | c2a37590 → 673b8953 |
| 提交前 | 审批 | becfc5ae | 253cc893 | d7ae26e9 → dac15350 |
| 提交前 | 换片 | aab81664 | d32a1b2c | b508cd42 → bf98a949 |

两个 API 进程共享隔离媒体目录。两请求均未完成时由独立连接核实 performance_schema.data_lock_waits 指向持锁者。审批先行时换片等待，终止第二组事务连接后换片返回修订 3。换片先行时审批等待，先放行换片取得修订 2，再等审批到达指定断点并终止连接。六次审批均返回 500。

原会话重读均为第一组 applied、第二组 approved，同一决定。修订 3 已选蓝图，a 已更新，b 与 c 均为底稿。原决定重送后修订 4 保持蓝图，b 与 c 一起更新。跨进程再次重送同号查回相同决定、画布及修订的回执，独立 GET 正文与修订不变。原会话两组各一项 applied，无重复。每例回环实收和结算各 3，请求占用 0。

无 .env 的独立树 backend，env -i，临时 HOME、TMPDIR，显式 PYTHONPATH=$PWD。同解释器路径断言输出 `/private/tmp/jellyfish-s02e7-76-recheck/backend/app/__init__.py`，子进程由装配传入本树路径。在全新 MySQL 8.0.39 上运行 `python -m pytest --noconftest -p no:cacheprovider -qs --tb=short tests/agent_validation/test_mysql_canvas_groups.py`，1 passed in 32.48s。含原五例共 33 笔实收。容器 8bc39514fcba 已停并核实移除。未运行全量或额外 Worker。
