# 59: 实际释放与未知空间

**What to build:** 将混合结果按原件、附属对象和可证实字节对账，重试不重复累计，失败和未知分开。（S12b 用户故事 60、71、74、76、77、78、97）

**Blocked by:** 34, 35, 57

**Status:** ready-for-agent

**规格对照**　I-06、G-05

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 混合成功、拒绝、待恢复、未知大小与零字节文件，分别记录确认估算、受理子集、已完成、失败和未知量。
- [x] 逐项核对隔离存储的原件和附属对象，只有实际核实完成及可证明的字节计入释放。共享对象、重启和重复投递不重复累计。
- [x] 恢复后重读最终统计，物理释放量无法证实时保留未知，不能把已受理、列表消失或读取失败当作完成。

## Comments

- 核对 34 的桶不可用与单键失败恢复、35 的对象锁与多进程中断、57 的同主体原单重查后，在 05e546617 上复用 35 的真实故障代理。初用 57 的完整制样流程在 Vite 构建取消后停止，切换夹具时 33259 和 51259 先后冲突，停止本票遗留进程后重建。t59.Xi83vM 首次业务失败，GET 原单缺 accounting，pending[4d4c1e82…] 读取失败。
- 登记时冻结原件登记长度。按同一件的存储键在 DELETE 前持久化 HEAD 实测长度，完成前逐键 LIST 复核。仅整件完成后公开长度，保留未知和零字节，独立预览单独计量，共享预览由最后清理者计入。旧记录不回填。首轮 t59.b6f1Tv 浏览器通过，后端 9 失败、15 通过，逐键提交导致模拟记账中断提前阻断预览，原清理夹具只支持孤儿分页。改成整件一次提交前置长度，更新夹具仅允许对刚删除的键精确复核。24 例复验通过。
- t59.sAQ2fR 增强复验。本人五件清单预计 464 B、未知 2，受理 3、异租户拒绝 1、未提交待核实 1。3ae53462 无登记大小，6ed4765d 零字节，875335a0 登记 232 B。Worker 在原件 DELETE 前及 204 后回执前分别中断，另两个进程并发恢复。共享预览拒绝时文件管理显示失败待重试 1、完成 2、原件 232 B，失败件不计。再启两个进程恢复后原件 232+0+232 B，附属 229+0+229 B，8 键减至 3，五次 204，保留 696 B。重复逐件提交均 409，重新打开文件管理和 API 统计一致。另批 8edc2046 在申请前已无对象，登记 232 B，清理完成后实际长度仍未知，重查第一单不变。提供方实收 0，物理空间与计费变化未知。
- 复建按 backend/tests/support/file_media_access.py 用后缀 59，空库、私有桶，MinIO 直连 38259 建桶，应用和 Worker 经 39259。不要预启动 Worker，根目录 Node 24 运行 S12A_FRONT="$CORS_ORIGINS" S12A_API="$VITE_BACKEND_URL" S12A_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/fileRestart.mysql.mjs --accounting。脚本管理本地提供方、故障代理及 Worker。隔离脚本为 /private/tmp/jf12-59-check 59 node front/tests/fileRestart.mysql.mjs --accounting。
- backend 执行 python -m pytest -q tests/services/test_file_cleanup.py tests/test_file_deletion_api.py tests/services/studio/test_files_delete.py tests/test_tenant_queries.py。环境无 uv，使用本票虚拟环境 python -m pylint app 10.00/10。pnpm --dir front run typecheck 通过，定向 ESLint 零错误、测试日志 6 警告。35259 独立 MySQL 8 nam36F7k 从空库升 57、59，降 57，再升 59，两次 b12059000001 单头。
- S01b、S02g.2 交接。迁移 b12057000001 → b12059000001，新增可空 file_deletion_batches.estimates、files.deletion_sizes，更新角色恢复校验头。登记及本人回执增加租户内文件查询，Worker 按件读写对象长度、清理后需按键列举权限，S3 HEAD 缺长度保留未知。GET /api/v1/studio/files/deletion/batches 增加 accounting，FastAPI 进程内 app.openapi() 导出并执行 pnpm --dir front run openapi:gen。无新增用途或通用任务字段、查询、领取及终态变更，不读 Trace。切表后同版重跑上述场景。角色恢复业务、全量及布局矩阵交集成线核对。
- MySQL 9.0 迁移专项复建。在 backend 设置 RUN_U04、RUN_U12、RUN_SCOPE33、RUN_U08 为 1，运行 python -m pytest -q tests/test_execution_preflight.py tests/test_retirement_scope.py tests/test_rollback_deltas.py tests/test_upgrade_reentry.py。首轮 4 通过，retire_reviewed_scope 与 reenter_upgrade 在 c08023000001 快照查 files.deletion_sizes 报 1054。仅旧快照补 NULL 默认值，复验前者通过，后者在 interrupt_execution_queue 的整行摘要遇 MissingGreenlet。移除新增列的延迟加载，保留原脚本的整行检查。上述两项 137.98 秒通过，其余四项同版重跑通过。后端 24 测试再次通过，python -m pylint app 10.00/10。
- 同步 67 和 58 至 b029a1603。productionJourneys.test.mjs 3 例、67 相关脚本语法及前端 typecheck 通过。t59.pdr3il 使用本轮修复重建，45c4ba3a、63335269、82146594 原件合计 464 B，独立与共享预览共 458 B，异租户与相邻原件保留，另一单 4f7a19ca 长度未知，生成实收 0。58 的助手路径由原票核对。

- 审查复验。f7430fcc7 持锁后按键重查共享持有人并核完同前缀分页。t96.Gtovle 私有桶保留两个邻件和共享对象，故障及迟到共享登记另见清理测试。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。t59.sAQ2fR 五件混合单及未知长度对照，t59.pdr3il 复核原件 464 B、预览 458 B。物理空间未知。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 533d55a6b 补验。t59.rNjj2p 预计 464 B、未知 2。三件受理、一件拒绝、一件待核实。两件完成时另一件共享预览待恢复，最终原件 232+0+232 B，预览 229+0+229 B，重放 409。另一单登记 232 B，事前缺失，实际未知。 首败与复建见[补验索引](../evidence/final.md)。
