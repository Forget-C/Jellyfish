# 09: 恢复、计量与维护入口

**What to build:** 任务维护者能追到恢复、计量、诊断及维护时的间接读写，查清谁有权继续、谁只可补记原请求事实。（S02g.1 用户故事 5、6、7、32、39、50）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读检查易遗漏入口 5、6、8，覆盖实际启动及维护路径，不启动进程。

**规格对照**　A-03

- [x] 从启动、占位、领取、等待复核、接管、过期、轮询、取消、下载和迟到补记追到执行权检查位置，区分同进程不同轮次、暂时无法核权与明确失权。
- [x] 列明原操作累计、根任务、模型派发、多版候选的归属校验，找出字符串字段集合、动态属性和间接调用对业务名称的依赖。
- [x] 核对 API 与 Worker 装配来源、维护循环、只读诊断、投影、原生查询和测试构造中的实际读写方。记录两端已有差异。
- [x] 保留进度更新前的资格、首次终态、锁顺序和异常收尾等疑点的来源与待复验条件，标识后续责任，未复现部分不得标为已修复。

## Comments

### A-03 · 入口 5、6、8 只读盘点完成

沿用 01 固定版 `be7f84d9e`。下列行号相对 backend/app，W 为 task_worker.py，C 为 services/task_claim.py，T 为 services/task_service.py。可用 `git show be7f84d9e:backend/app/services/task_service.py | nl -ba` 等逐处复查。与实施起点 f1f5abc25 比较 backend/app 仅新增独立 task_operations 契约，以下运行链未切换。

#### 5 · 恢复与执行权

- W186–217 → C33–49 跨租户仅找活动租户，每租户单独事务。单 Worker 重启 T1715–1740 清旧排队占位，跳过原文和分镜待答，远端有 ID 留待轮询。其余按未发画布、可恢复编辑、分镜、外发在途或未知逐项尝试重排或保留未知，未承接则中断。常规 tick 调 T1845–1858 扫到期排队、本地及无 ID 任务，外发中先尝试标未知，已有 ID 留给轮询处理。
- W248–330 按容量、阶段、模式和期限选取，排队每次生成 UUID，轮询沿用进程 ID。C TaskClaim.recover → T539–620 锁授权投影，排队占位后释放事务。C._restore 重建原成员，核租户、来源、任务访问和真实目标（含项目时间、画布归属及独立文本请求）。claim 条件更新复查发起人、占位、未取消和期限，claim_poll 以原持有者、发起人和远端运行态接管。临时不可核权释放排队占位或保留原轮询，明确拒绝按原占位写失败，画布节点同步目标，其余发布状态。C.recheck_waiting 每轮查一条无人持有的待答，暂时失联保留，拒绝则锁下复查阶段和事件游标再 finish。
- W317–329 将领取标识绑定执行会话，T1859–1869 对本任务按持有者锁行。services/llm/task_dispatch.py:62–125 在执行中复核原成员、权限、运行态、领取、取消、期限与依据。暂不可核权短事务标 checking_access 并重查，远端保留阶段，恢复后还原，不延长期限。明确拒绝停止派发。
- T1269–1301 私有可读且获取消权限才能撤回，排队、未知或待答直接终结，其余登记意图。W660–783、T621–774 以原请求查回未知、锁定不可替换的远端 ID，按取消标记尝试远端取消并记观察，轮询成功进入收取。W784–822 每份输出先重载核权，存储回调核实输入，交付前再核，T1302–1393 登记输出并核齐序号才可成功。下载异常可走画布恢复，其他失败见 W2202–2210。轮询标识复用不能证明同进程各轮旧回执隔离。

#### 6 · 原操作和计量

- services/llm/execution_ledger.py:34–71 由 operation_root 找根。普通首项必须自指，关联项锁根，根不可为重试且须自指。getattr 逐键比较 kind、project_id、tenant_id、initiator_user_id、target_type、target_id，另核 agent_input 和根进展格式 1。助手 text_chat 画布多版 T412 绑定 canvas、card、first，跨节点比较相同 canvas_variants，排除重试，以 operation_source 替代 target_id。services/generation_canvas/text_execution.py:15–22 还按候选和 canvas_check 选择授权范围及目的。
- services/llm/task_dispatch.py:158–229 以业务键、目标、专项判定选择派发规则，getattr(capability, kind) 此处读结构化格式能力。核冻结模型、配置和无凭据请求，预留分支再锁当前行核领取和依据，T775–830 经 reserve 回调分任务与原操作两层预占后提交。回执按 call_id 和完整 ref 匹配（execution_ledger.py:183–214），非活动只结算原请求，已结算仅补实报，不能恢复正文。活动完整响应按条件留存，校验写回再核领取及 received 编号。
- T1471–1568 按根 execution_state.operation_seconds 分项预占和结算，累计扣除当前项再核余额。T1569–1603 章节请求先根后当前，失权时仅支持迟到用量且有原响应的路径可经 settle_late_source 补记，不能继续业务保存。不要把这条路径和 execution_progress 的双层账目混用。

#### 8 · 启动、维护及间接依赖

- dev.py:77、main.py:74–93 经 bootstrap.py 主动注册供应商，W163–169、2225 起独立构造 Worker，默认单用户身份及权限，services/llm/provider_resolver.py:60、100 解析时调用同一供应商注册函数。业务提交 T59–69 取显式集合和 ONE_SHOT_AGENTS 的键，W248–330 分媒体与文本，W834–839 才按键和输出版本查 OneShot。供应商同源不保证两端业务版本一致，交 14 复验。
- W219–276 还推进交付、助手弃领恢复、画布审批编辑与生成、变更投影，独立安排文件清理和助手审查。dev.py:26–55 按 ID 只读 Task，经 getattr 字符串白名单含 kind 和时间，摘要读 result.design_diagnostics。services/task_queries.py:35、148–177 列投影、文件状态和类型筛选依赖 kind，隐藏旧自动验收。
- 仓库根执行 `git grep -inE '(from|join|update) tasks' be7f84d9e -- backend docs/development/guides` 可定位 task-operations.md:39 退役计数 SQL、backend/alembic/versions/ef72bbcb801a_single_user_ownership.py:195 历史读取。backend/tests 下 takeover_tracing.py:51 读进展，simplification_baseline.py:301 写快照，test_legacy_execution.py:47–74 构造旧状态及读取结果，services/test_task_result_batch.py:58 直接插入多类型任务，test_generation_canvas_video.py:186 注入会话构造 Worker。测试造数不授予生产写权限。

#### 原有疑点及责任

依据 generic-tasks-transition.md:93–101，以下仅确认代码位置，未复现、未修复。18、23 仅验契约，真实竞争交 S02g.2 与各业务迁移批次。

1. T846–855 先按 ID 和运行态更新再锁。接管后重放旧轮进度、正文、输出和完成，核对持久值与事件均不变，另验同进程连续轮询。
2. T1355–1393 已终态返回原行。services/directing/scene_storyboard.py:1006–1029 先锁场次，再按返回成功判断是否应用。分镜迁移须重放完成并计数，确认应用、回调和报告只一次。
3. T1350 起章节批次按项目、异根、当前加锁，普通模型预留由当前到根，T1875 起还同步业务目标。逐操作与受理、取消、接管并发核对共同锁顺序、扣减次数、事务回滚及文件查回。
4. T558 的直接失权与待答失效、过期、常规 finish 路径不同。各专项需分别验证目标释放、允许继续提取或阻止后项、升级中断不再提交。11、27、28 及后续联合集成复核并行分支增量。

仅做源码交叉核对及 git diff --check，不启动进程、不执行查询或业务测试。
