# S02f.1 集成审查及复验

审查基线 `7ce777717`，实施分支 `codex-s02f1-workflow-foundation` 的提交 `96be35899`，合并提交 `1598cc307`，修复提交 `4eb4e43a1`。合入时没有文本冲突。未改变产品入口、数据库结构、依赖版本或其他阶段的验收状态。

沿用 [S02f.1 规格](../spec.md)、[第 35 票同版矩阵](35.md)和[原审查记录](review.md)。两位审查者分别静态核对合并差异，以下位置按合并提交标识。首败、修复和运行复验由集成会话完成。两条审查线独立计数，重合项不相加。

## Standards

依据[开发规范](../../../docs/development/standards/development.md)的共享契约及验证要求、[任务执行架构](../../../docs/development/architecture/task-execution.md#状态与维护入口)、[标准业务流程专题](../../../docs/development/design/standard-workflows.md)及本批行为约束。位置相对 `backend/app/standard_workflows`，用例相对 `backend/tests/standard_workflows`。

| 序号 | 合并时的偏离及依据 | 处理和回归证据 |
| --- | --- | --- |
| 1 | `carriers.py` 269、751–784 按旧受理再算交付，纯图也可能漏掉未决诊断。规格 187、242 要求有效进展 | 最终交付沿用最新裁决，独立重核带入进展。见 `test_metering.py` 的 diagnosis 及 `test_carriers.py` 的 pure_graph |
| 2 | `carriers.py` 405–425、794–795 将一处来源失效扩大到整个提交。规格 170、174、285 要求隔离影响 | 拒绝只带对应对象。见 `test_sources.py` 的 local_source_failure，独立成果仍可交付 |
| 3 | `carriers.py` 553–557 只检查在途，已收待核仍能写入或启动任务。规格 188、278 要求先查有效回执 | 同范围先核回执，允许读取核验材料。见 `test_cross_carrier.py` 的 review_before_effect，核实前零生效，核实后可继续 |
| 4 | `metering.py` 70–88、115–127 只按主额度试算整组。规格 189 要求适用限制共同生效 | 试算和实际预占共用 `Operation.delegated_ledger`。见 `test_metering.py` 的 delegated_joint_work，委派仅余一次时整组两次不发首笔 |
| 5 | `metering.py` 29–37、84–88 丢失工具名和动作。专题 100 要求按原委派授权 | 传递受限工具名，按用途核对读写。见 `test_tool_followup.py` 的 delegated_tool，逐项对照工具和动作 |
| 6 | `carriers.py` 54–63、771 使用 completed 判断任务成功。任务执行架构 5–7、专题 75 规定五态 | 复用 `TaskStatus.succeeded`，等待和缺口由依赖表达。见 `test_joins.py`、`test_replay.py`、`test_carriers.py`。原矩阵的 completed 是历史样本 |
| 7 | `carriers.py` 280–297、751–759 随宿主可选信息切换运行上下文，丢失步骤引用。规格 133、148–149、235 | 同一 `Actions.steps` 提供当前范围只读引用。见 `test_carriers.py` 的 step_references |
| 8 | `__init__.py` 25–30、73–74 无原提交键时可换主体，嵌套时可恢复已收窄授权。专题 98、102、110 | 子流程继承当层租户、用户及许可。见 `test_assembly.py` 的 standalone_child 及 `test_origin.py` |
| 9 | `__init__.py` 87–88、101–107、157 未在装配时发现可知的错误参数。见 [03](../issues/03-definition-assembly.md) | 对签名可读的构图、输入和反馈适配器先做单参数绑定检查。见 `test_assembly.py` 的 incomplete_contract |
| 10 | `carriers.py` 588–590、843–849 受限入口仅认显式原提交，忽略宿主已查回的记录。见 [17](../issues/17-restricted-invocation.md) | 两种来源都核对原提交，缺失则拒绝，不启动替代执行。见 `test_entry.py` 的 lookup_and_repeated |
| 11 | `tests/architecture/test_execution_boundaries.py` 70–73、266–292 漏掉类型收窄和另一分支上的无效检查。见 [33](../issues/33-single-advancer.md) | 常规架构测试检查实际接收路径，补入两个应拒绝的反例。仅覆盖可静态识别的路径 |

另有六项维护建议，均属审查判断。测试辅助函数 `material` 名称含义较宽（Mysterious Name）。两个入口的来源核对重复（Duplicated Code），已统一到 `Origin.rejection`。`Result.resource_action` 深入额度结构（Feature Envy / Message Chains），材料种类和用途依赖字符串（Primitive Obsession），专业委派和建议反复传递相关字段（Data Clumps），动作分派模块承担多种变化（Divergent Change / Repeated Switches）。本次提取了委派试算和动作核对，其他重命名、类型扩充及大范围模块拆分未纳入本次修复。

## Spec

以下行号对应[本批规格](../spec.md)。未发现需要移除的额外业务入口。

| 序号 | 要求及首个偏离 | 修复与复验 |
| --- | --- | --- |
| 1 | P1，188、278「先查有效回执」。已收未验时仍能再次生效 | 见 `carriers.py` 动作核对及 `test_cross_carrier.py`。写入与启动分别覆盖 success、saved 及核实后放行 |
| 2 | P1，187、242「原载体的有效进展」。诊断后仍给出交付，普通动作忽略依据变化，纯图忽略可信进展 | 统一读取宿主及执行中更新的进展。见 `test_metering.py`、`test_authority.py`、`test_carriers.py`。依据变化后接收数为零 |
| 3 | P1，203、285「独立成果丢失和误报完成」。乙回执未知时甲丢失，或用旧终态覆盖当前重核 | 停止时取已完成、获准、确实复核通过的交集，排除风险。见 `test_restart.py` 的 unknown_retry 及 `test_mixed_script.py` 的 old_completion |
| 4 | P1，190「动作前重核主体、租户」。独立子图同操作号可换用户或租户 | 见 `test_assembly.py`。换主体、重新扩围均拒绝，缺主体按原规则返回 invalid_context |
| 5 | P1，189「不可拆工作明确告知缺口」。主额度足、委派额度不足时仍能发第一笔 | 见 `test_metering.py` 的 delegated_joint_work。拒绝时没有接收和残留预占 |
| 6 | P1，173、271「独立工作可继续」。局部恢复被全范围预检阻断 | 按当前范围恢复，原操作仍核对整个目标。见 `test_restart.py` 的 local_resume。甲仅执行一次，乙未知仍返回 unknown，范围外不计交付 |
| 7 | P2，188「新增、取消或复用时重核预留」。无新增模型调用的复用未释放必要份额 | 见 `test_workflow_plan.py` 的 reused_review。重核宿主给出的计划，无额外请求 |
| 8 | P2，187、265「专业委派按原委派路径核对实际归属」。已授权工具也被拒绝 | 见 `test_tool_followup.py` 的 delegated_tool。取证与生效核对不同权限，越界不接收 |

规范线共 17 项，含 11 项行为或契约问题和 6 项维护建议，最严重的是待核回执仍可触发写入或新任务。规格线共 8 项，最严重的是回执核实前允许再次生效。两线所列行为问题已修复并经针对性回归。

## 集成版复验

使用无环境文件、无业务数据的独立源码副本和既有 Python 3.12 虚拟环境。对照修复提交核实了 1,799 个后端文件的内容。以下命令在副本的 `backend` 目录运行。V1 使用合成反馈、实际 LangGraph 和共享执行规则。

```sh
python -m pytest -q --collect-only
python -m pytest -q --tb=short tests/standard_workflows tests/architecture tests/agent_execution
uv run pylint app
```

- 合并后先复验原 870 项，全部通过。补入反例先观察两批 29 和 3 个失败用例。修复后进一步发现，局部重入把范围外的未知回执报为未授权，缺失主体的子图产生属性错误。补充两项恢复断言和一个缺失主体用例后，先复现再修正。这些首败包含同一场景的多组参数和对同一用例的加强断言，不作独立问题数统计。
- 修复版共收集 3,940 项。针对性 902 项均通过，含流程 383、架构 82 和共享规则 437。按 [35 的选择条件](35.md)复核原 14 个反例，接续 5、控制 5、工作申请 4 均在 437 项内。E1、E2 及 E6 的调用保护仍按 35 的 80 条故事、48 个场景逐组读取。通过数不代表真实图调用次数。
- 全应用 Pylint 初验发现两个函数返回分支过多。分离委派规则准备和动作前核对后复验 10.00/10，退出码 0。未改变静态检查基线。

### 历史环境缺口

上一版报告中的回环监听限制及强制轮询结果原样保留。允许本机回环后，单验 `tests/test_dev.py::test_api_reload_with_open_event_stream_becomes_responsive` 在默认监听方式下通过，未强制轮询。

下列均为既有后端回归。仅使用本机已有镜像、随机回环端口、合成记录、一次性数据库和本地存储。没有调用真实模型、生成媒体或接触实际业务库。测试产生的回执只供验证。

| 用例范围 | 首轮及复验 |
| --- | --- |
| 共享 MySQL 222 项 | 按[专用库指南](../../../docs/development/guides/database-upgrade.md)用 `tests.isolated_mysql` 创建迁移和种子并运行。合跑 206 通过、1 失败、15 个准备错误。将这 16 项按下述用例组切到新库，1、8、2、2、3 项分别通过，合跑未通过记录保留 |
| 分镜维护 9 项 | 首次把应用库和副本指向同一临时库，维护入口按设计拒绝。重新准备 `jellyfish_check_retirement_*` 空库，迁移后只指定测试库，保留应用库与副本分离，直接运行 `tests/test_storyboard_retirement.py`，9 项通过 |
| 隔离存储 33 项 | 独立 MinIO 测试桶运行 `test_storage_integration.py`、`test_tenant_storage.py`、`test_file_access_api.py` 中的存储用例，全部通过 |
| 全新合成库 1 项 | 单独迁移 `jellyfish_check_retirement_s02e7_*`，只在此副本运行 `test_inventory_preserves_queue_files_and_receipts`，通过 |
| 一次性 MySQL 9.0 容器 15 项 | 启用原测试的 `RUN_U04/U06/U08/U11/U12/SCOPE33/H01/H02/H03/H05/H06` 对应环境变量，按原路径从 Git 读取 U11 历史源码。首跑 14 通过，`test_retire_waits.py::test_mixed_waits` 在升级前置步骤出现 MySQL 2013 连接中断。修复版独立重跑该用例通过，未证明连接中断的根因 |

**合跑对照。** 在 `7ce777717` 和 `4eb4e43a1` 各准备独立 MySQL 8.0.39 空库。先运行 `tests/directing/test_mysql.py::test_mysql_concurrent_design_cut_and_take_writes`，再同库运行 `test_approved_canvas_generation.py` 的 restarted_worker 和 `test_canvas_assistant_draft_api.py` 的 first_save，均选 MySQL 参数。两版的前一项均通过，均留下两条排队视频任务、一条排队审查任务和名为 OpenAI 的提供方。后续模拟接收端均观察到两次 POST，预期一次。重读任务确认旧任务也被领取。随后新建 openai 提供方均命中 `providers.uq_provider_config_name` 唯一约束。不能据此推断同一请求重发，也不能把合跑记为通过。

复验时按以下边界分别从空库开始。审批重启 1 项，画布草稿、助手恢复和编辑 8 项，助手编辑 2 项，画布列表和并发保存 2 项，独立画布 3 项。每组均保留原断言、Worker 和调用次数要求。没有修改其他业务或放宽测试。

### 常规回归与计数

1. 在第一批修复后的独立源码副本执行 `python -m pytest -q -rs --tb=short` 并记录 JUnit XML。默认收集 3,938 项，3,656 通过、280 跳过、2 失败，另有 5 条 Alembic 的 path_separator 弃用警告。该副本在全量运行期间保持不变。后续修正只涉及标准流程的三个模块及两个测试文件，最终修复版完整重跑了受影响的三组测试，覆盖先前的 900 项和新增 2 项。共享执行模块与默认全量副本一致。
2. 两项默认失败均来自 `tests/test_dev.py`。源码归档不含 Git 修订，Worker 身份登记中的 revision 为空。提供当前分支只读 Git 元数据后该项通过。API 热重载用例健康检查返回 200，但 10 秒内进程号未改变。曾在默认监听下通过，提供 Git 元数据后两次整组默认复验均为 9 通过、热重载 1 失败。保留此不稳定项。设置 `WATCHFILES_FORCE_POLLING=true` 后该文件 10 项通过。开发命令、运行时身份和对应测试文件相对审查基线均无改动。
3. 对照修复版收集清单，用模块、测试类、用例名和参数匹配各次 JUnit 结果。默认跳过的 280 项与补验通过清单逐一匹配。未受影响的常规用例 2,748 项、最终针对性 902 项、开发工具 10 项及隔离补验 280 项合计覆盖 3,940 个不同用例。无漏项和额外计数。该数字只表示各条件下都有通过记录，默认全量、默认监听稳定性、共享 MySQL 混跑均未判为一次性通过。

### 合并范围与后续边界

合并时及复验后核对 S05b、S09b 实施分支和在用工作树，含未提交文件。核对点分别为 `944ec6eeb` 和 `8722fc8d0`，与本轮 117 个路径没有重叠。未合入这两条工作线，尚未验证它们将来的联合行为。原规格和 35 张票的 141 条验收记录与实施分支一致，仅新增本记录。

本次核实 S02f.1 的无模型 V1 行为。真实剧本转换与持久化恢复竞争仍交 S02f.2，真实 Harness 双向协作仍交 S02f.4。未启动后续实施。其他阶段的受阻、未验证及未通过状态保持原样，特别是 S02c 第 32 票、S06a、F637、S06f 第 27 票和历史第 80～84 票。
