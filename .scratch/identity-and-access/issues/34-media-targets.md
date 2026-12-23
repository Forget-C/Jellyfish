# 34: 专属资产任务定位

**What to build:** 导航项目为空时仍按真实资产确认任务归属，已知租户却无法确认项目的旧任务仅限该租户管理员查阅。（S02d 用户故事 36、62、63、71）

**Blocked by:** 23、33

**Status:** ready-for-agent

**交付范围**　E 后台执行。沿用 S02b 受理与恢复。

**验收边界**　经项目资产生成公开受理、状态与重试入口，覆盖专属和库内两种来源。

- [x] 演员、场所、道具、服装分别构造导航项目缺失的合法提交，按真实对象固定归属，不把项目专属任务当作库任务。
- [x] 错误项目、错属素材和目标删除不转变为无项目共享任务。导航字段和实际归属矛盾时不得据前者放行。
- [x] 合成旧任务按可靠依据还原。仅知租户但无法确定项目的历史限该租户管理员查阅，依据不足不得续跑，合法无项目任务仍可正常处理。

## Comments

实现 `7565aa387`，基于 `c00b3b06c`。复现分析任务一直排队、专属演员图片任务未出现在所属项目列表、旧任务遗漏项目时失读仍返回 200、库内任务用裸文件编号引用专属图仍返回 201。修复后：

- 资产分析和生成入口用受限会话。按路径锁定真实资产和槽位，按持久化项目核执行资格，生成任务单独从资产固化项目。四类无导航项目的图片任务在实际项目列表可见。只读可轮询，重放同一 Idempotency-Key 拒绝，失读后状态 404。现有资产入口用同一 POST 重试，没有另设资产重试接口。
- `require_task_access` 调用 `verified_task_project`，查回、重试和 Worker 恢复均核对实际父级。旧任务用合成历史状态验证，真实父链可核时按项目，无法核实时同租户管理员可看状态，普通成员和外租户管理员 404，重放 409。实际 Worker 结束该任务，受控提供方零请求。错误项目、槽位删除、错属裸文件均不按库任务放行。合法库内任务通过凭据轮换、实际 Worker 和交付回查。发布以原条件更新版本，持锁期间 ORM 校验并关联文件。
- SQLite 组合回归 59 通过、1 个 MySQL 专用用例跳过，包括 test_asset_task_access、test_asset_analysis_tasks（9 项）、test_asset_image_runtime_credentials、test_generation_tasks_api、test_task_admission、test_project_resource_ownership_api、test_tenant_bulk、test_publishers、test_task_queries、test_structured_asset_prompts 及 test_generation_worker_boundaries。Pylint app 10.00/10。未调用真实模型或开发存储。
- 36 继续接入任务中心、结果、输出和授权分页，44 负责事件续读，50 验证运行中失权，65 验证同号重建，66 核旧任务接续。本票未覆盖全量回归、真实多账号、MySQL 时序和浏览器联验。
