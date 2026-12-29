# 27: 架构差异与遗留判定

**What to build:** 集成人员能把已存在的职责交叉与本批新增违规区分开，并确认新增操作没有绕开写入、权限或智能执行约束。（S02g.1 用户故事 7、8、52、53、54、55、56、59）

**Blocked by:** 03, 11, 24, 25

**Status:** ready-for-agent

**验收边界**　对照 03、11、24、25，以同一版本核对架构正反例、存量清单与实际改动。

**规格对照**　H-02、G-01、G-02、G-03、G-04

- [x] 将最初版本、实施集成版本和新增变体逐项比对。原有问题、待复现疑点、新增违规、已修复和未验范围分别给出证据及责任方。
- [x] 复核同源登记、真实依赖方向、任务写入与生命周期约束、可选能力暴露及普通扩展范围。识别经别名、间接路径或动态调用藏入的业务判断。
- [x] 合法查询、展示、历史列解释和业务适配仍可用。检查未以放宽授权、删除旧检查、扩大允许名单或将新路径藏入旧差异的方式消除失败。
- [x] 新增违规列为阻断，保留首败与修复后复核。存量未通过项只按已有证据解释，不能充当新增行为的永久例外。

## Comments

### H-02 同版架构复核

- 固定 be7f84d9e 对照 8bf9e0992 加本票检查。git diff --numstat be7f84d9e -- backend/app backend/tests/architecture 仅新增 task_operations 公共包、检查及清单。原执行许可清单、已有断言、业务分派、任务服务及授权路径未改，未发现新增生产违规。新增违规或关键契约失败由本批实施方修复后才可放行。
- G-01、G-02 首败均返回空列表。test_task_independence 的 test_keyword_forwarding_cannot_hide_dispatch、test_reflection_alias_cannot_hide_dynamic_execution 和 test_generation_worker_boundaries 的 test_typed_alias_cannot_hide_lifecycle_write 分别复现关键字转交分派、S02e 反射别名执行、带类型别名写状态漏检。本票补追踪后均命中。保留投影、适配、计量读取与精确版本查找正例，任务写入清单无增删。
- 存量按 03 的 39 个任务相关点和 7 个同名异表点逐行比对，历史列回退及查询文件无改动。业务及任务维护者在迁移时复核事务归属，跨模块传值、动态拼接、原地 JSON 修改与原生 SQL 仍须追至实际写入才可判定。11 的历史缺证和 S02f.2 未通过项保留。
- G-03、G-04 核对 registry.assemble_pair、test_assembly、test_feedback 和 test_capabilities。双端缺项和权限不符被拒，普通扩展仅追加声明，执行器只接收校验输入和获准回调。未增加服务、事务或外部入口。未切换真实路径。
- 在 backend 执行 .venv/bin/python -m pytest --noconftest -q tests/architecture tests/task_operations，含 test_application_execution_boundaries 共 231 通过。两检查文件 pylint -E 通过。额外全规则扫描与 8bf9e0992 同为四条提示，原检查 R0916，03 新增部分 R0911、R0916、W1514 供审查方跟进。全量与类型检查交 28 同版汇总。
- git log、merge-base、diff、show 复核三分支与 11 相同，共同起点 2c26ec4b2。联合集成方仍须验证 S11 83bbcb7e5 的 discuss 到助手授权及真实执行，S12b 48b933ab9 的 task_queries 后继同文件接管与 S10b de85ccc8e 的 SUBMISSION_UNKNOWN 保护共存，以及重排继承时间、剩余额度、取消恢复和迟到结果。未合入、未运行真实服务，联合提交重跑 26～28。
