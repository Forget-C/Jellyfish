# 24: 任务核心与 S02e 独立

**What to build:** 维护者能确认普通任务不依赖智能执行，业务适配器仍可连接两套能力并复用原有执行规则。（S02g.1 用户故事 49、50、51、52、54）

**Blocked by:** 02

**Status:** ready-for-agent

**验收边界**　以 02 的最小公共入口和现有架构检查为依据，核验真实依赖方向与成对反例，不切换现有智能入口。

**规格对照**　G-01

- [x] 普通操作可在没有智能执行上下文的条件下使用。通用任务核心不解释模型、预算、专业进展或具体业务目标，S02e 不反向取得任务生命周期控制。
- [x] 允许应用装配与业务适配器组合两套能力。核对已有一次性 Agent、媒体处理和直接调用可复用的业务约定，不为后台复制智能执行规则。
- [x] 对照合法声明与通过别名、运行时导入、间接调用或目标名称实现的业务分派，能定位新增反向依赖以及绕过原执行保护的路径。
- [x] 保留现有共享执行入口检查和合法只读展示，不扩大例外名单，不引入新的智能账本或业务名称路由表。

## Comments

- G-01 基于 be7f84d9e 的现有分派，在 ef8f1fe5f 复核。新增 `backend/tests/architecture/test_task_independence.py` 扫描 task_operations 与 agent_execution，阻断跨包依赖、动态加载与按业务字段分派，保留适配装配、只读展示和通用标识比较。现有共享执行审批清单与生产代码无变化。
- 可复核路径（backend/app）：services/one_shot_agents.py 的 OneShotAgent.invoke 与 SCRIPT_SIMPLIFICATION 供 services/chat/analysis_tools.py 直接调用，services/chapters/tasks.py 提交同一声明，task_worker.py 按 (kind, version) 查 ONE_SHOT_AGENTS。媒体继续复用 services/generation/media_execution.py 的 build_media_input、deliver_media 和 generation_canvas/media_processing.py 的 execute_processing。业务侧沿用原有智能控制与累计，普通调用见 tests/task_operations/test_ordinary.py。
- 红绿记录：初始检查缺失，随后动态调用漏报 8 例，业务判断漏报 7 例，首次扫描误报正常版本索引和保留字段校验 3 处，补测反射别名与辅助函数传参又发现 2 处漏报。修正后新文件 28 例通过。在 backend 运行 `.venv/bin/python -m pytest --noconftest -q tests/architecture tests/task_operations` 共 217 例通过，含 test_application_execution_boundaries。
- 静态检查覆盖明确的语法样本，模块内按名称追踪简单赋值及本地函数位置参数，存在同名误报和复杂运行时构造漏报可能。未切换或实跑业务、模型、数据库与 Worker。27、28 在最终集成版复核新增变体、并行分支差异及全量回归。
