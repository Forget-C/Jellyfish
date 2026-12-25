# 32: 归属重放与回执

**What to build:** 核实未知结果，旧请求不能恢复已撤销的归属或移除后来重建的归属。（S12a 用户故事 21、57、61、75）

**Blocked by:** 25

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 B、G。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。移除和删除只用可丢弃样本。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 加入和移除分别模拟成功后回执遗失，先核实原意图及当前归属，再决定是否重试，不重复生效。
- [x] 同一操作重放返回可解释的结果，改变文件或项目后不能沿用原确认。两端重读无重复归属或错误副本。
- [x] 加入后又移除，旧加入请求或回执迟到不得恢复归属。移除后重新加入，旧移除同样不得解除后来建立的关系。
- [x] 失败时保留可恢复的选择并说明哪些变化已生效，不能按同名新项目或同名新文件继续原操作。

## Comments

- 起点 `05df300c8`，已核祖先 `303f00319` 和依赖 25。按规格两条边界，从公开入口造样。首轮 `/private/tmp/s12a-env/t32.LdMipJ` 的 `af423b89` 在移除后重放加入，乙错误重现。自动审批拒绝在已初始化的合成库追加迁移，已停止并移除该轮容器。改用 `/private/tmp/s12a-env/t32.R6lqf9`，MySQL `68d4d63f6f06`、MinIO `0da1ec7fc1fb`，在 33232、39232 核对空库与无桶后，按 stage.sh create、check、init、serve 从空库升级到 `c941bd302e32`。未操作真实数据。
- 在 serve 前端快照用输出的三个变量运行 `node tests/fileReplay.mysql.mjs`。加入修正后 `f5ee9c3e` 通过。移除首败 `2a79078a`，旧移除错误解除重新加入的乙，修正后 `039c80ab` 通过。回执查询首败 `d7c9863e` 405，补接口后 `4846c4ce` 通过。兼容登记及释放首败 `f9ae32b1`、`84bd1361` 均错误返回 200 并改变归属，修正后 `b133966e` 通过。浏览器 `9e8fd3b2` 旧调用缺请求号返回 422，接入生成客户端后 `351eaabd` 通过。
- 两端需同步切换。PUT、DELETE 归属操作每次确认传新 UUID request_id，重试沿用原号。原操作结果与归属同事务提交。GET 同路径带原号和 action 核实 changed 与 present，操作人、意图、目标不匹配不复用。旧 PATCH 附 usage、DELETE upload-retention 可带请求号，无号时相同主体和参数视作同一次确认，反转后重新操作须显式给新号。无历史回执的切换前请求无法追溯，不回填业务数据。
- 扩展样本 `b4d5f2b5` 原件 `0852ae06831e47d29dc48d7aaeff541e`。丢弃加入及移除响应后核实原请求和当前归属，再按原号重放。反向操作后重放不改变关系。并发同号加入仅一份归属，跨文件争用仅一方成功，另一方 409。换同名项目、同名同内容文件、动作或发起人不能沿用原号。撤权后写入及核对均 403，异租户 404。Chromium 全局加入后甲、乙和全局各查到同一 ID，项目页移除后重开乙为空，全局仍有甲，下载字节一致。
- `node tests/fileJoin.mysql.mjs`（23da6cad）、`fileRemoval.mysql.mjs`（c97e76fb）、`fileGlobalRemoval.mysql.mjs`（9eb690a1）通过，分别覆盖权限失败、恢复选择、重试、两种语言两种主题十视口。回执丢失用公开 API 客户端丢弃响应模拟，未拦截浏览器响应。受控主体不能替代真实账号，未覆盖真机、全部并发时序及 S12b 永久删除。
- `pnpm --dir front run typecheck` 通过。共享环境禁写字节码，`uv run --no-sync pytest -q` 指定 test_file_access_api、test_files_storage_api、test_file_deletion_api、test_tenant_queries、test_tenant_requests、test_generation_canvas_lifecycle、test_database_baseline_business 共 21 通过、23 跳过（缺这些用例的专用环境）。`uv run --no-sync pylint app` 仅报既有 projects.py:244 E1101 和 chapters/tasks.py:431 R0916。
- 合入 17 后从 51298 重生契约，保留使用状态字段，给 17 用例补齐加入项目请求号。隔离目录 `/private/tmp/s12a-env/t98.wshDey`，Chromium 41298 依次运行 fileReplay、fileUsage、filePosition 三个 mysql.mjs 脚本，样本 93a141e2、c60c7c9f、936574c6 均通过。前端 typecheck 通过，文件、租户和数据库基线相关 pytest 36 通过、17 跳过。
- 补记 32 票树后端全量与分批复跑。隔离目录 `/private/tmp/s12a-env/t32.R6lqf9` 下，`pytest` 首跑 2367 通过、240 跳过、30 失败、38 错误、5 警告。68 项均报 PermissionError。开放本机回环后，`loopback` 记录 14 项通过，`rerun-ids` 列出的另外 54 项在 `rerun` 全部通过。对比首跑清单，未列入后批的 14 项均来自 test_agent_tool_access.py。分批复跑未覆盖首跑跳过项，未重新完整执行全量套件。
