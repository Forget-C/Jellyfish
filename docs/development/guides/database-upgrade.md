# 数据库升级与回退

## 从空库开始

供应商配置版本 `174afba8895d` 要求升级前的 `providers` 表为空。已有配置时迁移会中止并保留数据；初始版本请使用新的空库部署。

使用空的 MySQL 库配置当前版本的 `DATABASE_URL`。此基线从空库建立系统表，不导入旧环境的配置和业务数据。旧数据库继续由对应版本的代码管理。数据库非空且没有 Alembic 版本记录时，迁移入口会拒绝执行。遇到版本缺失或表结构不匹配时，先核对目标库和代码版本。

Compose 依次启动 MySQL、迁移、系统种子，再启动 API 和 Worker。使用自行提供的 MySQL 时，在 `backend` 目录执行：

```bash
uv run python -m app.scripts.migrate_database
uv run python -m app.scripts.seed_system_data
uv run alembic current
```

核对当前 revision 与 `uv run alembic heads` 输出一致，并按[本地开发指南](local-development.md)启动 API 和独立 Worker，检查健康接口和 Worker 日志。种子为默认租户初始化模型设置和四条系统模板，详见[系统种子](../architecture/database-migrations.md#系统种子)。供应商、模型及所需凭据通过新环境的管理入口配置。

## 在专用 MySQL 核对基线

创建单独的空测试库，设置 `JELLYFISH_TEST_MYSQL_URL` 指向该库。库名以 `jellyfish_check_` 开头。需要执行场次 MySQL 用例时，使用 `jellyfish_check_directing` 前缀。校验入口在连接前检查目标配置，并把迁移、种子与测试进程统一指向该测试库。在 `backend` 目录运行：

```bash
uv run python -m tests.isolated_mysql migrate
uv run python -m tests.isolated_mysql seed
uv run python -m tests.isolated_mysql pytest -q \
  'tests/test_database_baseline_business.py::test_new_project_reads_current_canvas_assets_and_production[mysql]' \
  tests/services/test_task_mysql.py tests/directing/test_mysql.py
```

重复执行迁移和种子应保持唯一的版本记录、全局设置和内置模板数量。业务用例通过 API 创建本轮数据，使用模型与对象存储替身，实际运行 Worker；再次执行整组用例时使用专用空库。

### 回归真实 Worker 的启动与审计

审批重启回归可用以下命令独立运行。入口在启动前校验测试库，为本轮分配随机对象前缀，并清除继承的孤儿扫描授权。

```bash
uv run python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_edit_api.py -k restart
```

新增真实 Worker 进程测试时复用 `tests.worker_process`。专用 MySQL 必须与测试入口指定的连接一致，最终传给子进程的对象前缀必须位于本轮的验证范围。SQLite 测试使用临时目录里的独立数据库，并显式禁用真实 S3。配置不匹配时，入口在运行 Worker 前退出。审批重启用例在同一隔离环境中核对批准结果和原回执重放。

启用[孤儿扫描](../reference/env.md#启用孤儿对象扫描)时，每次成功删除都会在 Worker 日志留下 `orphan_object_deleted` JSON 事件。可按对象键、桶和前缀定位删除，再用 Worker 标识及 UTC 时间对照运行记录。

## 新基线之后的升级与回退

跨过归属扩展版本 `ef72bbcb801a` 时，空库沿用普通入口。旧库须先停旧 API、Worker 和旧页面写入，备份并核实原始部署仅含单用户资料。仅此情况下，先在 `backend` 目录单独运行 `uv run python -m app.scripts.migrate_database --confirm-single-user`。不要把确认参数固化在启动配置中。来源不明或混有其他系统数据时不得确认。过渡版本不能用于正式切换。

扩展会检查原父链、请求唯一性与审批指向，已有资源一次性归入默认租户，用户任务与私人记录归内置管理员。原署名、回执与消耗不变。按日志逐项复核活动任务、审批、待追加、会话和画布占用的原依据。不能确定项目的旧任务只供租户管理员核查，不凭管理员身份恢复。中止后保留原数据和诊断，若已有 DDL 生效，使用升级前备份和对应代码回退。

按目标版本核对 `alembic current` 和 `alembic heads`，确认 API 与 Worker 使用预期库。停写并备份后执行正式迁移和种子入口，成功后再启动应用。MySQL DDL 可能部分生效。失败后先核对版本与实际表结构，再按已执行的步骤处理。回退初始 revision 需要恢复备份并使用对应代码。

在 `backend` 目录执行 `uv run alembic revision --autogenerate -m "describe schema change"` 可生成后续 revision 草稿。提交前人工审查 MySQL DDL、约束和已有数据的影响。

## 从 v1.0.0 升级到 v1.1.0

v1.0.0 的数据库版本为 `174afba8895d`。停写并备份后，先检出 `v1.1.0` 标签或使用对应版本的镜像，再运行上文的迁移与种子入口。该版本的迁移终点为 `a9d237cc18e1`，再次运行迁移时无待应用的修订。迁移入口始终执行所用代码的 `alembic upgrade head`，使用更新检出会继续应用后续修订。

回退到 v1.0.0 会移除本次新增的画布助手、审批和会话事件表，以及模型和实验会话上的新增字段。需要保留升级前的数据状态时，恢复备份并启动对应版本的 API 和 Worker。

## 隔离副本的旧队列中断

仅在已备份、停写且独占的开发副本使用。核实 `JELLYFISH_STORYBOARD_COPY_URL` 指向该副本。在 backend 运行 `python -m app.scripts.interrupt_execution_queue <全部待中断任务编号> --plan`，各编号以空格分隔。将标准输出原样保存到副本外，核对库名、迁移版本、任务范围、引用和前后摘要。另有等待需要一起解除时，按组合维护入口核对，不能分批中断。

获准后用同一组有序编号，将 `--plan` 换成 `--approved <已核准清单路径>`。任务和终态事件在同一事务写入，不唤醒后继。回执不明时用原清单重入，确认返回 `already_retired` 或本次完成的 `retired`。清单变化、引用不明或有剩余触发时保持停写，重新核对。命令不负责重新开放写入。

## 已退役的章节划分历史接入

章节划分历史导入命令及迁移 `c3e7f9a1b524` 可在旧提交 `6c76deea` 中查阅。`v1.1.0` 已移除导入命令，新基线通过正常保存建立划分版本。维护原数据库时，先核对其 revision，使用与该库结构匹配的代码，并在停写后备份和核实恢复路径。

旧迁移 `c3e7f9a1b524` 只允许在版本表为空时降级，已有保存或导入记录时须用升级前备份及对应的应用版本恢复。若旧库还涉及移除镜头数据的 `8ac4e702bf58`，排队或运行中的旧任务会阻止该迁移。降级无法重建被移除的数据，恢复同样依赖迁移前备份。
