# 05: 项目读写固定租户

**What to build:** 同一服务在绑定会话内创建和读取项目，提交、回滚、并行均不换租户。（S02d 用户故事 5、6、11、135、138）

**Blocked by:** 04

**Status:** ready-for-agent

**交付范围**　B 数据库。

**验收边界**　以受限会话经同一项目业务服务写入并重读，使用共享隔离 MySQL 和独立并行会话。

- [x] 可信主体或已持久化的任务确定逻辑范围。业务只取得当前会话、同租户新会话工厂及受限资源访问能力，无需知道库名、连接参数或手写租户条件。
- [x] 两租户各自创建并重读项目，同一标识在错误范围内按不存在处理。提交、回滚、已加载实体及连接池复用不改变会话租户。
- [x] 同一原子操作共享事务。并行子任务各开独立会话，延迟、跨线程调用显式沿用不可变范围和工厂，不能只靠全局变量。纯维护与调度发现不开放通用绕过参数。

## Comments

在 `e72002dce` 的 04、11 上验证。入口用可信主体构造 `app.core.tenant_access.TenantAccess(principal)`，重启时按任务持久化的原租户和发起人先经 IdentityProvider.resolve 再装配。实例作为 DataAccess 传入，`async with access.session() as db`，原子操作内复用 db，提交和回滚仍由原事务控制。通过 `db.access` 显式传递同范围工厂，延迟及并行工作各开会话，线程将操作调度回原池事件循环。存储走 `access.storage`。维护、调度无跳过隔离参数。

- 隔离 MySQL 8.0.39 空库经 tests.isolated_mysql migrate 升至 ef72bbcb801a。test_tenant_access 三项通过。用项目路由相同的 create_and_refresh、get_or_404 交错写入和重读，Tenant 和 tenant 使用同一用户，跨域读取 404，提交、回滚、缓存、连接池复用、并行及线程延迟调用均核实。原可通过 add 挂入脱离会话的异租户实体，现拒绝挂接并回归。容器已清理。
- SQLite 同组和 test_current_user 合计 15 项通过。uv run --no-sync pylint app 10.00/10，评分缓存受限。
- 本票只验证已绑定的项目 ORM 读写，未全局切换 get_db。06～08 继续明细、引用及批量保护，18 接公开项目入口，33、37 接实际任务持久化及恢复，75 验证双库。未作全量集成或真实多账号结论。
