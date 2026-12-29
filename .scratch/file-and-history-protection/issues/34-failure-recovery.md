# 34: 持续故障与恢复

**What to build:** 重开文件管理定位失败项和安全原因，恢复后接续原申请，其他文件照常处理。（S12b 用户故事 71、75、76、79）

**Blocked by:** 33

**Status:** ready-for-agent

**规格对照**　I-04

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 让存储持续失败后关闭并重开文件管理，可定位受影响文件、安全原因和已有恢复入口，不泄露存储凭据。
- [x] 失败期间原件不能重新被选用，另一合格文件仍可正常完成，进度更新不中断用户其他操作。
- [x] 恢复隔离存储后沿用原申请核实实际完成，不要求新授权，不产生额外生成请求。

## Comments

### I-04 持续存储故障与原申请恢复

- 前置 33 已核对 03d228a74、t33.ZDEuhu 和逐对象重试实现。沿用已确认的 Chromium 文件管理、公开文件与画布 API、隔离 MySQL、实际 Worker、本机故障代理和私有 MinIO 直连清单。沿用 33 的合成旧预览关系，其余都经业务接口。仅合成数据，受控生成提供方实收核算独立于 Trace。
- 首败为 `tests/test_file_deletion_api.py` 三例，整桶不可读返回 HEAD 404 时误报 deleted。改为仅在 HEAD 判断缺失时用租户存储按原键前缀复核，仍存在、无法列举或结果截断均保留申请。失败只记录布尔标记，完成时条件清除。三例复验通过。随后未提供失败清单时 API 用例缺 data，新增分页接口后三例通过。浏览器首败 t34.o0CzBp，重开普通目录找不到存储失败原因。
- 4fefb68fd 实测 t34.sjodCm，三次申请分别对应 a275dc56、099672f7、ba44b6de，含三原件、两独立预览。整桶 404 时五次复核，五键均在，三件 pending。重开 /files 可见三个 ID、安全原因与自动重试提示，未见合成凭据、桶名或原始错误。原件 DELETE、预览 DELETE、原件 HEAD 分别持续拒绝后仅保留对应三键。三件预览、下载共六次 410，画布选用三次 422 INVALID_MEDIA_FILE。核对进度后保留首件故障，另两件完成，上传按钮焦点未变。解除最后故障，三件原申请均重开已删除，桶内 5 → 5 → 3 → 1 → 0，五个键各一次 DELETE 204，业务 DELETE 共三次，提供方实收 0。物理空间留待 59，多 Worker 见 35。
- 复建沿用 33 的隔离环境，后缀 34，空库，MinIO 直连 38234 初始化，API 与 Worker 经 39234。按 33 设置 S12A_FRONT、S12A_API、S12A_PYTHON，在根目录运行 `S12B_PERSISTENT=1 node front/tests/filePartialDeletion.mysql.mjs`，出现 pending, verify storage 后在 backend 运行 `python -m app.task_worker` 至结束。应用和测试均避开业务 .env。
- S01b、S02g.2 交接。迁移 aa1101000001 → b12034000001 单头，files.delete_storage_failed 默认为假。Worker 失败时条件写入，HEAD 缺失时新增按键前缀的 ListObjectsV2，缺列举权限将保留待重试。新增 `GET /api/v1/studio/files/deletion/failures` 依现有文件可见性分页，详情 FileDetailRead 增加同名布尔值。由当前 FastAPI 直接导出 OpenAPI 并运行 pnpm --dir front run openapi:gen，避免占用共用 8000。无新增业务引用或任务字段、任务查询与终态变动，业务不读 Trace。任务切换后复建上述路径，并核对并行迁移头及角色恢复严格版本校验。
- 测试环境另建 jellyfish_check_34，经 `python -m tests.isolated_mysql migrate` 迁移，JELLYFISH_TEST_STORAGE=1 直连隔离存储。执行 `python -m pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_studio_files_service.py` 23 通过，包含真实不存在的桶、另一用户与另一租户不可见、MySQL 行锁。pnpm --dir front run typecheck 通过，定向 ESLint 零错误、五处测试输出警告。无 uv，使用虚拟环境 python -m pylint app 10.00/10。四个角色及资产脚本同步当前迁移头断言，node --check 通过，未重跑其业务全程。前端交互只验证这里的 Chromium 样本。全量回归交集成线执行。
- 迁移专项使用本机 mysql:9.0 一次性容器。在 backend 启用 RUN_U04、RUN_U12、RUN_SCOPE33、RUN_U08 为 1，运行 `python -m pytest -q tests/test_execution_preflight.py tests/test_retirement_scope.py tests/test_rollback_deltas.py tests/test_upgrade_reentry.py`。首轮 4 通过、2 失败，test_retire_reviewed_scope 与 test_reenter_upgrade 的 c08023000001 旧快照查询尚不存在的 files.delete_storage_failed，MySQL 1054。31670dda3 仅在旧快照使用迁移默认值 false，升级后仍选真实列比较。同步至 43b216c9c 仅增加其他票的记录与测试，无本票运行路径变化。
- 上述两项修复后按原环境单独复验，2 通过（143.20 秒）。连同未受影响的四项，六项均有通过记录。

- 审查复验。f7430fcc7 持锁后按键重查共享持有人并核完同前缀分页。t96.Gtovle 私有桶保留两个邻件和共享对象，故障及迟到共享登记另见清理测试。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。t34.sjodCm 重开可见安全原因，一件仍失败时另两件完成，原申请恢复。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 533d55a6b 补验。t34.mdxvNl 整桶拒绝、逐项恢复，5→5→3→1→0，失败原因安全，上传焦点保持。下载及预览六次 410，绑定三次 422，五键各一次 204。后端 23 通过。 首败与复建见[补验索引](../evidence/final.md)。
