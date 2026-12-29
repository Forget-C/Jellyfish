# 35: 中断、重启和并发领取

**What to build:** 在删除前及已删未登记时中断，重启并重复领取，逐对象核实结果只生效一次。（S12b 用户故事 73、77、78、97）

**Blocked by:** 33

**Status:** ready-for-agent

**规格对照**　I-05

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 分别在实际删除前和原件已删但状态未登记时中断 Worker，再重启、并发领取和重复投递同一申请。
- [x] 按存储前后与逐件回执查明完成事实，区分已完成、无权与暂时故障，附属对象不遗漏。
- [x] 最终只有一次有效结果和一次可核实的空间变化，其他文件、同名新文件和其他租户均不受影响。

## Comments

### I-05 实际 Worker 中断和重复领取

- 对照 33 的 t33.ZDEuhu 单侧失败、元数据拒绝及自动恢复，沿用已确认边界。Chromium 经文件管理提交和重开，公开 API 核对 pending、重放与下载。一次性 MySQL 和私有 MinIO 仅放合成数据。经本机代理中断真实 Worker 并核对 DELETE，直接列桶按键和对象长度对账。上传不能指定预览，只在隔离库补造独立与共享的旧预览关系。实收计数取本机受控提供方。
- 首败 t35.Xx5RZ5。原件 08855f37 成功删除但未登记后重启，两个 Worker 都向代理发出同一预览的 DELETE。代理在转发前拦住并停止测试。第一版行锁修复 t35.KCTK5m 并发通过，t35.lEtsTi 增加共享预览 403 和重放后通过，两轮后端 23 项通过，含 33 缺少隔离 MySQL 的两项行锁用例。扩大回归并为旧清理夹具补齐 33 增加的 HEAD 后，tests/services/test_file_cleanup.py 首例失败，另 11 项通过，查明行锁版在存储 I/O 期间持有数据库事务。弃用该版，保留并加强原断言。
- ec12c637b 改用同一 MySQL 连接按租户、对象键取非等待命名锁。原件和预览均领取后以短事务按 ID 复核共享关系，最后退出的文件负责共享键。事务外执行存储操作，记账后释放锁，其他 Worker 可继续处理无关文件。SQLite 只用作单进程测试。依赖所有 Worker 同版及同一 MySQL 实例，未验证数据库连接与存储请求同时中断的情况。
- t35.vqmFKP 先截获 02d7a871 的原件 DELETE 并终止 Worker，8 键不变。再让 MinIO 成功删除原件，扣住响应并终止第二个进程，7 键且原件申请 pending。重放后两个新进程分别领取 02d7a871 预览、215fc356 原件。最后 bb690b73 所需共享预览被拒绝，4 键且仅该申请 pending。恢复后再次重放并启动两个进程。最终 3 原件各 232 B、独立与共享预览各 229 B 分别一次 204，合计对象长度减少 1154 B。邻件、后上传同名文件和 other 租户文件仍能下载原内容，共保留 696 B。三件成功后再次提交并重开仍为已删除。提供方实收 0。仅为对象长度，不推断底层磁盘或计费变化。
- 复建按 [隔离环境](../../../backend/tests/support/file_media_access.py) 使用后缀 35，MinIO 端口改为 38235，init_storage.py 用该直连地址，其他进程仍用 39235。启动 API、前端，不预启动 Worker。仓库根运行 `S12A_FRONT="$CORS_ORIGINS" S12A_API="$VITE_BACKEND_URL" S12A_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/fileRestart.mysql.mjs`。测试管理代理及六个 Worker 进程。另建授权给 synth 的空库 jellyfish_check_35，在 backend 设置 JELLYFISH_TEST_MYSQL_URL 指向该测试库、JELLYFISH_TEST_STORAGE=1、S3_ENDPOINT_URL 指向 38235。先执行 `python -m tests.isolated_mysql migrate`，再执行 `python -m pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_studio_files_service.py tests/services/test_file_cleanup.py tests/services/test_storage_integration.py::test_real_storage_output_history_and_deletion`。
- S01b、S02g.2 交接。文件清理增加 GET_LOCK、RELEASE_LOCK 及逐件引用复核查询，内部文件仓储与清理服务契约变更，无新增业务引用、迁移、任务字段、通用领取与终态、公共模型、OpenAPI 或生成请求。业务不读取 Trace，观测待核。任务表切换后按此入口同版重跑。
- t35.vqmFKP 上述后端 36 项全部通过，含 MySQL 两项行锁、存储 I/O 无事务、真实存储输出历史。前端 typecheck 通过，定向 ESLint 初次检出块内函数，调整后仅两处测试日志警告。后端定向 Pylint 10.00/10。首次 uv 缓存访问受沙箱限制，授权后离线且禁止依赖同步。
- 同步 34（ff446b09c）后在 28e3f0cef 增加公开故障标记和 ListObjectsV2 断言。t35.HLSH4u 的两库均升至 b12034000001。重启后 2b7e4dba 预览与 6928938a 原件并行，e336c551 的共享预览 403 后故障标记为真，恢复后全部为假。代理证实对 2b7e4dba 和 e336c551 两个已删原件执行清单复核。重演 8→7→4→3 个对象、5 次成功 DELETE，保留 24e5c263、30fe7b65、其他租户 32cee07c，生成实收 0。后端同套 36 项全部通过，前端 typecheck 通过，定向 ESLint 仅两条日志警告。
- 合并后在 backend 离线禁止同步依赖运行 `uv run pylint app`，10.00/10。

- 审查复验。f7430fcc7 持锁后按键重查共享持有人并核完同前缀分页。t96.Gtovle 私有桶保留两个邻件和共享对象，故障及迟到共享登记另见清理测试。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 补验。t35.eEZlCC 两次中断、双进程接手及共享预览故障，8→7→4→3。三原件 696 B、两预览 458 B，邻件保留 696 B。后端 37 通过。 首败与复建见[补验索引](../evidence/final.md)。
