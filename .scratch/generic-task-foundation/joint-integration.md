# S02g.1 联合集成复验

本记录追加于原 28 票、review-fixes.md 和三线首批联合记录。保留历史结论、首败和未跑项。验收范围为清单、无模型 V1 和架构约束。业务回归验证现有路径，不表示 V1 已用于生产。

固定基线 6dc1c95e27950a304af5f1de2c466865d9f3a03f 已包含 S10b 85f6bed30、S12b 48b933ab9、S11 83bbcb7e5 和联合修复 bb7703979。共同祖先 be7f84d9e，实施头 fb3f295e4 与原复验头 858cba945 仅票据有差异。独立树 /private/tmp/jf-s02g1-joint，分支 codex-s02g1-joint。合并 c12a0e6b2 无文本冲突。修复 c85ff9df1、95a72bb3f。复验代码 95a72bb3f080922a4a8fc6a87069254b57cdcae5。未改业务服务、API、Worker、迁移、前端或现行登记，未合入 S02f.2。

## Standards

1. P2，test_generation_worker_boundaries.py 的 task_writes 漏掉 execute(select(Task)) 后 scalar_one 与 query(Task).first 取得的行。补传递和行提取识别，列投影保留为读取。
2. P2，test_task_independence.py 的 business_dispatch 漏掉命名常量和枚举比较。增加常量、枚举及小写字面量赋值反例，保留同目标身份比较和同引用精确版本查找。
3. P2，definition.py 对有别名的合法输出实例误判失败。按真实字段核对并保留原实例，字典路径继续严格校验。
4. 复核两项 P2。浅展开会接受非法子模型，按展示序列化比较会漏掉排除字段的默认值变化。补嵌套非法实例和隐藏默认值漂移反例，递归展开模型、列表、元组和字典。反例均已通过。静态检查仍不穷尽跨模块传递、反射、原生 SQL 或 JSON 就地变更。

## Spec

1. P1，D-03、E-04、F-04。模型序列化后重建可能重复转换、遗失别名或丢失位置。受理后分开固定原意图、解析输入与实际参数，每次从解析输入重建并在执行前比对。实例重验不以再次转换后的结果替代原成果。验证 externalOffset 为 3，实收 offset 为 2，slot 为 2，重放两次保持一致。
2. P2，B-04、C-02。裸 BaseModel 可装配却无法调用。登记拒绝非模型和裸基类，给出输入或输出、键及版本。远端样本换用可实例化的空输入模型，不改变动作权限。
3. 复核两项 P1。防止子模型非法值交付和隐藏默认值漂移。两个反例各自先失败，95a72bb3f 通过。业务模型仍须提供确定、能严格复验的字段，动态默认值不一致时在调用前拒绝。未验证真实事务。

## 七项联合裁决

### 1　清单通过

依据 issues/01、03～11 和 be7f84d9e 到 6dc1c95e2 的实际增量。用现行 TASK_KINDS、ONE_SHOT_AGENTS 对照 01 逐键表，23 个在用，17 个 OneShot，输出版本 1 不能用作执行版本映射。

- 04、05，S02g.3 的 9 键。人物、场景、道具、服装四种分析，text_chat、图片、视频、验收、本地媒体处理。涵盖项目和库外貌、资产档案、候选、实验室、拍摄与画布。新增方案讨论是直接调用。助手轮次、预检、批准、工具直返、卡片多版和实际受理分开。固定交付视频按位置核对承接首帧，处理状态提示不等同新建任务。文件管理新增来源、用途和可见性读取。
- 06，S02g.4 的 5 键。创意、精简、一致性、修正、章节分析。独立文本、草稿归属、正式章、工具、批次、内部修正、等待答复与停止沿原入口。无新增操作键或切换。
- 07，S02g.5 的 9 键。划分、拍摄检查、备注、线索、对象提取与整理、拍摄方向、分镜、已保存分镜检查。保留草稿、逐场、补缺和批次差异。摄影区当次授权仍走 shooting_direction。选角关联、采用、选片和领取均不能推导出新任务。
- 08，S02g.6 汇总退出。directing_design、directing_review、directing_review_revision 仍在现行集合，submit_ai、submit_review、修订及预览、重试和 Worker 领取须分别封闭。canvas_auto_check 为集合外旧名，保留升级识别，不推断按 ID 可见或可执行。
- 03、09，保留事件游标、双列 setter、追踪快照、维护写入和章节等存量。核对受理、身份复查、预算预占与结算、根任务、超时、查回、回跳、订阅、文件引用、启动接管、旧审批及升级重入。task_sources、one_shot_tasks、dev 展示、detach_execution_step、维护 SQL 未随三线替换。增量见下文。10 的对照仍限只读。

### 2　S11 链路通过，15 仍待验

chapters/plan_assistant.discuss 校验请求、修订、引用、代次和在途互斥，写 PlanAssistantTurn。CanvasAssistant.discuss_plan 经 AssistantDispatch.dispatch 在外发前锁会话、核资格、模型与预算，回写前再 verify。只挂载讨论技能，未传入画布写入上下文。技能登记、模型支持工具、工具开放、当前有资格、当次批准及实际任务号须分别证明。

画布生成独立走 approval_tools、approved_generation.submit 核 scope 和 submit 权限、冻结预览。_advance 检查决定、组、激活和快照，先查原回执，_admit 复核预检后才经 CanvasRuntime.submit、generation/submission/submitter、TaskService.submit 到 Worker。拒绝、旧依据或无资格不得触发生成。

planAssistant.mysql.mjs --eligibility 讨论不增任务。摄影区另行授权得到 f8bcd403，两次受控方向调用，候选成功未采用，失效授权 409。--partial 验证互斥、重置和跨代引用。test_plan_borrow、test_approved_canvas_generation 和 tests/standard_workflows/test_entry.py 另验证借用、审批后恢复和受控登记。未发现真实产品中可成对验证的“已注册未开放”和“开放但当前无资格”流程。S11 仍为 44/45，试验注册和摄影区授权不代签，不添加新入口。

### 3　S12b 文件保护样本通过

task_queries._appearance_input_state 的 aliased(Task) 和 aliased(TaskInput) 是关联 EXISTS 读取。后继须关联原任务并实际持有同文件，父记录仅该位置变 history，另一文件仍 recoverable，子记录 queued 继续保护。局改明确拒绝历史化，普通可重试与归档中保留，输出无交付事实为 unknown。task_file_state 的远端未知优先于取消终态。file_metadata 逐个检查 TaskInput 与 TaskOutput，非 history 拒绝释放，另核 Take 和固定帧。file_access 的读取依据不扩大使用资格。SQLite 合成对照、MySQL 文件接口及删除事务并发读见下。首批 45/45 不扩展至批量解除、永久释放和完整生命周期。

### 4　S10b 恢复、迟报和画布样本通过

TaskService.requeue_unsent_canvas_media 只退回同一领取者、submitting、无远端号且有未发标记的媒体。claim 复核未取消及未到期，沿用首次 started_at 和 deadline_at。Worker 用剩余窗口限制实际执行。test_canvas_submission_recovery 增加真实二次领取读回两个时间值，保持相等。短窗口 3 秒不接受 5 秒迟报。未知只查原请求，不支持查询则保持未知，显式确认新号另计。先取消再丢回执与先未知后停止跟踪都保持保护。原号轮询、下载中断、上传丢回执及发布回滚未重复生成。settlement 区分本地取消和远端成功，迟到不覆盖当前输出。

- planCastingDelivery.mysql.mjs --linked 复验 plan_delivery._check_continuity。本场撤销和新增按场次、参与者及角色关联，漏选拒绝，画布 c8b13caa 第 2、3、5 镜一起更新至修订 2、3。动作替身和独立换图不扩大范围。
- 同脚本 --withdraw 复验八次实际用图顺序、明确不用、主图、视角默认、唯一非默认及歧义、失权、临时不可读。末次成果 a07d9c87。仅合成图和本地受控端。
- planShot.browser.mjs --paired-updates 复验选择和核对页备注取消保留、确认重置、外窗更新和旧片播放，重开修订 4。
- deliveryScope.browser.mjs --original-claim 复验同件多用途、已领与未领、失权、中断和过期。shotOriginals.browser.mjs 用 503 和重新领取验证四个用途，画布 60567147。
- 保留 S10b 77 票 24 实证、53 部分，231 项中 176 实证、54 部分、62.3 未触发。工作台原 100 项有 66 失败，混跑停滞未归因，未重跑整套及 40 格矩阵。

### 5　迁移头、契约与护栏

alembic heads 唯一 aa1101000001，前驱 c09b62000001，新增 plan_assistant_turns，未变更 tasks。空 MySQL 连续执行正式迁移两次。人物恢复 scope 在同一隔离连接接受当前库、服务实例和头，事务内改为旧版本拒绝，回滚后再接受。未运行真实人物恢复或业务清理。

合并后原测试 test_application_task_writes_match_reviewed_sites 首败 1 败 7 过，索引 38 首次不符。逐个核对 CanvasAssistantTurn 的加载和构造后，只调整以下五个位置。均为助手轮次的 execution_progress，不是 tasks 写入。

| 源文件 | 旧行至新行 | 对象与原因 |
| --- | --- | --- |
| assistant.py | 294 → 295 | origin，压缩状态 |
| assistant.py | 1507 → 1529 | turn，轮次预算收尾 |
| assistant_execution.py | 530 → 533 | turn，迟报结算 |
| assistant_execution.py | 628 → 631 | origin，压缩进展 |
| assistant_execution.py | 645 → 648 | row，压缩结算 |

377、380 两处 turn 和 latest 仍为轮次。46 个候选保持 39 个任务相关、7 个同名异表。TaskService 内的时间窗口、取消未知写入单独审过，Worker 只调整执行超时。未增加例外、放宽扫描或重建清单。原未纳入静态证明的动态写入仍须追到事务持有者。

### 6　26～28 同版回归

证据根 /private/tmp/jf-g1-results。后端独立工作树内 uv sync --offline --frozen --link-mode copy 创建 Python 3.12 环境，未加载业务 .env。常规测试用 env -i、独立 SQLite 和临时目录。外部边界均为合成本机环境。以下命令在 backend 运行，python 指 .venv/bin/python。

| 命令或入口 | 结果和日志 |
| --- | --- |
| PYTHONPATH=. python /private/tmp/jf-g1-results/inventory.py | inventory-final。28 票、44 条唯一直接边均指向更小编号，114 项已勾。核对原交接追溯表的 64 故事和 A～H 共 32 场景。沿用原表的逐项限定，A、H-03 为清点 |
| python -m tests.task_operations.replay all | final-all，157 通过。replay.py 逐条核对 SAMPLE，Random(42) 乱序连续两轮 314 通过，单选 ordinary::test_required_input_rejected_before_any_action 通过，空选择及 unknown 分别退出 4，见 replay-summary、final-shuffle、final-single、final-empty、final-unknown |
| python -m pytest --noconftest -q tests/architecture tests/task_operations | arch-final，286 通过，含 129 架构和 157 契约 |
| uv run --offline --frozen --no-sync pylint app | lint-final，10.00/10。初次窄范围检查写缓存受限，最终指定独立 PYLINTHOME |
| uvx --offline basedpyright --outputjson | **未通过**。base.json.gz、final.json.gz、compare-final.py、final-diff。1.40.3，两版 11765 个错误，警告 233602 → 234197，净增 595，无 notes。按相对文件、严重性、完整消息和次数比较，消除消息内两树绝对根、行列位置和 _DataclassT(N)@replace 临时序号，新增与消失错误均 0。初比 124 对差异含绝对路径。新警告主要为测试的未知类型、未标注参数和未使用返回，生产契约涉及 Any、动态字段、类型收窄和防御检查，保留类型债。原实施分支 11613 错误、净增 552 警告另记，不作本次基线 |
| git diff --check 6dc1c95e2 | 通过 |

首败顺序和证据。red 为旧位置。red2 为五反例失败。green 的首次合跑 201 过 1 败，内联 model_dump 的 json 常量触发分派检查，拆开取值与比对，保留护栏。red3 复现非法构造实例未拒绝，改为核实际字段。中间合跑 282，增加异常和漂移后 c85ff9df1 合跑 284，回放 155、乱序 310。nested-red、drift-red、alias-red 各有一次失败。c85ff9df1 全量因上述复核在 1093 过、11 跳过时中止，见 full，不计通过。该版类型 11765 错误、警告净增 579。原实施首败和两轮审查见原交接、各票及 review-fixes.md。

业务专项与合跑有交集，不累加。三线业务与迁移代码和 6dc1c95e2 一致。第二次修复只涉及未接入业务的 V1、契约样本与架构用例，同环境未变化的业务结果沿用。

- business。python -m pytest -q tests/test_{appearance_input_state,canvas_submission_recovery,plan_borrow,generation_canvas_images,generation_canvas_video,approved_canvas_generation,file_access_api,file_deletion_api,remote_media_task_events}.py tests/standard_workflows/test_entry.py，157 过、35 跳过。新增文件保护和领取用例另见 joint、claim 及最终全量。
- mysql.sh、mysql。一次性 MySQL 9.0 和私有 MinIO 容器，随机回环端口，独立 jellyfish_check_g1joint 库及 jellyfish-g1joint 桶。python -m tests.isolated_mysql migrate 两次，验证人物 scope。python -m tests.isolated_mysql pytest -q tests/services/test_task_mysql.py tests/test_file_access_api.py tests/test_appearance_input_state.py 共 21 过、1 弃用警告，含独立 SQLite 文件状态样本。同入口 tests/test_canvas_submission_recovery.py -k mysql 10 过、10 未选。
- upgrade、scope-retry。RUN_U04=1 RUN_U08=1 RUN_U12=1 RUN_SCOPE33=1 python -m pytest -q tests/test_{execution_preflight,upgrade_reentry,rollback_deltas,retirement_scope}.py。首轮 5 过 1 败，SCOPE33 首次升级到 c08023000001 时 MySQL 2013 断连，尚未到业务断言。新容器 RUN_SCOPE33=1 python -m pytest -q tests/test_retirement_scope.py 原设置 1 过。未认定断连根因，未计六项一次全绿。
- 浏览器用前端独立 pnpm install --offline --frozen-lockfile --ignore-scripts --package-import-method=copy，Node 24.22.1 和无头 Chrome。命令为仓库根 node front/tests/ 加上文脚本与参数。browser.sh 每轮临时 MySQL 8.0.39、合成媒体、私有存储及独立端口，见 browsers、s11 和 b编号目录的 result、out/backend.log。40、12、54、53、81、82 分别对应关联选角、默认图、草稿、领取、资格、重置。shotOriginals 单独 SQLite，见 shot-originals。另跑 68 batchProduction.browser.mjs --target-exit 通过，见 cancel。迟到编号、撤镜、取消确认与未确认、输入保护和旧结果不改选片分别核对。

### 7　下一批准入和切换边界

按 ADR 0125、delivery-map、generic-tasks-transition 和票 10，S02g.2 的启动前提仅为本批交付。下列旧版采集和切换门槛不得由本次合成结果抵扣。未实施 S02g.2，未开启其他后续阶段。

| 对照 | 切换前补采及无容差要求 |
| --- | --- |
| 原文精简 | 固定未保存原稿、项目、归属、章或草稿版本与响应。核请求号、防重冲突、恢复累计、公开正文有无及顺序、终稿候选、精简保存和原稿替换、放弃重开。不得越权采用或覆盖失效依据 |
| 画布远端视频 | 固定卡修订、输入顺序、原件摘要、授权和故障时点。分计生成、原号查回、轮询、取消、下载与交付。未知不重发，迟到不改终态或选片，缺字节只续取原结果，确认归属和失权 |
| 本地处理 | 首帧、尾帧 PNG 和首音轨 MP3 分列。手动接入已上传源与现有自动发布触发分别比较，同源防重、换源拒绝、无轨失败、后继、引用及容量释放。隔离上游后模型实收、执行记录与预算占用均为零，单列工具次数 |

每路先冻结新旧提交、依赖和迁移版本、配额、存储、Worker 数、合成输入摘要、并发、到达节奏、批量、预热、冷热和轮次。在改旧路径前测受理至回执、至终态及重读时刻，活跃执行及排队、人工和远端等待，吞吐、并发、CPU、内存、槽位，数据库读写次数和行数、锁等待次数和时长，快照大小及峰值，各类实际调用。单次与跨恢复累计分别统计中位数及范围，预定容差、单位和方向，零基数按绝对量。缺数据或容差、超界或出现禁止动作均阻止切换。

字段升级须覆盖 tasks.kind 全部读写、筛选展示、历史、活动接管、维护与旧记录防误执行。逐键证明版本映射，未知拒绝。另验真实升级重入、抢占和失权、目标与累计及同批资源锁顺序、首次有效转换同事务回滚、事务外动作按原凭据防重。之后 .3、.4、.5 各按 9、5、9 迁移含试点，.6 汇总退役和旧机制清零。真实部署、真实费用和服务质量均未签收。

独立待验保留 S02e.7 84/86，U-01 默认值差 72、J-04 和故事 146 部分通过。限定空库及两种 v1.0.0 升级不覆盖 19 起点，保留退出 255、计算列异常、3780、断线超时、接管不可比和 Worker 窗口首败。S02f.2 的 G-03、G-05、G-06 缺证、维护降本未证、任务及活跃耗时超限、F682 三项失败仍在。原 112/112、34/34、1023 通过均只归属原实验。S02f 编排继续暂停，历史首败与限定重测沿用原交接、各票和原联合记录。

## 最终裁决

**本次固定版本满足 S02g.1 限定交付，S02g.2 具备启动条件。** 可在本版冻结三路旧路径和规划字段升级。实际切换前仍须达到第 7 项门槛。S11 第 15 票产品对照、全量类型未通过和前述历史欠项独立保留，不能作为真实业务、部署或后续编排的通过依据。

最终代码 95a72bb3f 使用带 Git 元数据的独立工作树执行 python -m pytest -q，一次 3914 通过、282 跳过、5 条 Alembic 配置弃用警告，2257.49 秒，退出 0，详见 full-final。跳过项不计通过。最终验收提交只新增本记录。

## 未合入的并行进度

2026-12-29 08:09 UTC 抽查，以下版本不计入七项裁决。

- codex-s11-remaining 75095590f 已修改助手、审批、布局、提问和执行。assistant.py 的 turn.execution_progress 已移至 1548。未来合入需重新追踪实体、位置、权限、批准和实收，不能套用本版 1529 的记录。
- codex-s12b-remaining 21d195bca 新增 b12034000001，前驱 aa1101000001，新增 files.delete_storage_failed，人物恢复校验已跟进。另改文件权限、使用位置、释放和清理。若先吸收该版，须重新冻结集成点，重查唯一头、旧库升级与重入、人物恢复拒绝、未知文件保护与任务读写，再据新基线决定切换。不能沿用本次单头结论。
- 两线分支自验、未提交工作和之后提交均不转记本版。集成树待主会话统一合并，不推送，不自动回合。
