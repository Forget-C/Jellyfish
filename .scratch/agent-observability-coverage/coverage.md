# 开发观测覆盖清单

基线 `2b45e80eb`。入口名按 [API 路由](../../backend/app/api/v1/routes/) 的 text.py 及 studio 下同名模块定位。表中场景是各负责票的复核方法，只有附实收或导出证据的范围可用于下结论。接入归属与证据强度分别更新，公共行编号供专项引用。改动入口、模型适配、导出过滤或集成版本后由责任票重新核对，41～49 汇总同版证据。业务独立查公开回执、受控实收和正式重读。内存只能验证本进程，OTLP 接收只证明已检查的字段，Phoenix 界面以 48 的人工记录为准。

## S01b 部分交付

首次汇总应用版本 `3d6650171`，人工记录 `566a469bd`。末轮修复 `8ec13a3b2`，全量回归 `70c30ef7c`，并发与资源复验 `a5c16d429`。按 [49](issues/49-final-acceptance.md) 汇总，49 张票共 174 个验收项，173 项已勾选。[48](issues/48-phoenix-walkthrough.md) 第 2 项未通过。勾选数包含调查与交接，不能换算为路径覆盖率。以下按样本区分结论，较早实测保留原版本。

| 范围 | 结论与复核依据 |
| --- | --- |
| 公共与存量 | [41](issues/41-version-scope.md) 在 `03064320e` 补齐批量、对象与分镜受理关联，P1～P7 与十一类业务按下表逐项取证。[43](issues/43-integrated-hosts.md) 在 `5410cc34a` 补后台工具名，Phoenix 收到 submit_analysis_task 与任务父子关系。标准流程仅核基础图。 |
| 已合入增量 | [44](issues/44-integrated-media.md) 在应用 `03064320e` 核 S05b 场次补图、S09b 交付等。回环 OTLP 与实收、重读对照，交付零生成，另行画布提交才有图片实收。主动视频制作、多卡并发待验。S02f.2 新入口按文末功能票接手。 |
| 跨进程接收与诊断 | [42](issues/42-integrated-diagnosis.md) 在 `fc144eb91` 核 Phoenix。80 重放两次受理、一次实收，HTTP 成功后 Reading 结构拒绝，原文定位未执行，完整缺端清单靠事后复核。F637 全文六次已收，尚余两次但无合法动作，另有限三次触限组。短稿恢复只查到末两次，前三次接收待验。章节负责人复现中断时核对接收与退出，不能推断未发。 |
| 业务等价与修复 | [46](issues/46-failure-equivalence.md) 保留故障对照和首败。`3d6650171` 已复验 Chat、Responses 采集异常隔离、流中断与取消用量、分镜答复父级、工具重放身份及结算。章节草稿答复仅静态核对，随章节接续由负责人补实收。 |
| 信息保护 | [45](issues/45-content-safety.md) 在 `86f69f899` 核受限样本与容量，超限可能仅余校验类型。修复后 46、49 复查获准单候选输出、嵌套参数省略、编号与内容限制。已查样本未见受限标记，未查接收器内部日志。 |
| 资源与退出 | [47](issues/47-runtime-cost.md) 在 `a0c2da458` 比较单次、长章、工具、并行四类负载。不可达时精简 Worker 退出约 4.3 秒，队列饱和仍只实收一次。[49 最终复验](issues/49-final-acceptance.md#a5c16d429-最终版资源复验)在 `a5c16d429` 重测四类负载与队列饱和。不可达时精简 Worker 停止 4389 ms，工具组 API 停止 3401 ms，未见业务重试。未测长期内存。 |
| 人工可见性 | 48 部分可辨。用户找到受理与执行顺序、校验首错和修复后的模型输入输出。工具参数与结果未通过，工具样本早于修复。S01b 维护者在展示或消息映射调整后先复核保护与容量，保留人工缺口，未经另行授权不重复界面验收。 |
| 开发使用 | 按[手动调试](../../deploy/phoenix/README.md#隔离环境手动调试)开关两端并查已有标识。49 复核 42、43、48 检索记录，撤销临时端点后隔离普通启动成功。业务与评测独立运行，以下观测联验仅按需执行，不加入默认测试或 CI。 |

[历史质量结论](issues/39-chapter-diagnostics.md)不变。80 首轮失败，其余两轮与 81～84 未验证。F637 全文仅部分达成，完整事实与跨业务全程仍受阻。S02c 32、S06a 反例、S06f 27 部分通过及 34 原判保留。

## 独立精简对照

使用[独立联验环境](../../deploy/phoenix/README.md#后端独立联验)，在无业务环境文件的 backend 检出使用开发依赖，临时 SQLite、合成稿与回环提供方。先执行 `python -m tests.simplification_baseline`，再对隔离 Phoenix 执行 `python -m unittest tests.api_phoenix.Reception.test_handoff tests.api_phoenix.Reception.test_usage`。不进入普通回归。证据仅保留安全结论，[01](issues/01-baseline.md) 记录本次核对。

| 版本与来源 | 实际可辨 | 限制 |
| --- | --- | --- |
| [S01a 09](../agent-observability-infrastructure/issues/09-acceptance.md) 在 db9755f45 复核，含早期样本 | Phoenix 接收 API、领取、线程、模型和 HTTP 父子关系。成功一次，旧拒绝两次、submission_failed | 不含正文、模型名、完整错误或费用。草稿交接不证明正式章模型已接入 |
| [S02e.7 12](../agent-execution-cutover/evidence/12.md) 从 e91f12396 起，另同步 8e6e87178 | 本地 OTLP 解析到 API 与 Worker 服务上报。精简成功各一次，排除耗时后开关结果相同。正式章三次查证修正与实验室一次无任务流有业务实收 | 未核对完整父子关系、模型用量属性、工具内容和轮次链路，接收端非 Phoenix |
| 2b45e80eb 精简 | 同号同任务，异稿冲突，201、201、409。成功与 HTTP 400 各实收一次，规范化请求摘要前缀 783eb1f91b486aea。成功回执与合成预期一致，输入 120、输出 30。拒绝为 provider_failed，无成果，用量不可得一次 | 按当前公开结果比较计划与阶段，开关比较仅剔除三处 elapsed_ms。不能沿用旧拒绝次数，也不能从追踪还原提示词 |

本版 Phoenix 已核成功链路父子关系、API 先结束后领取、同一任务与请求标识、HTTP 200 及仅一份 120/30/150。缓存、零值、缺失、非法和拒绝组对照 HTTP 次数与用量属性。拒绝组未单独核完整父子关系。

## 七类公共入口

| 编号、宿主与入口 | 代表场景与区别 | 接入归属 | 证据强度 | 负责票与复核点 |
| --- | --- | --- | --- | --- |
| P1 受理与领取，text.create_text_simplification_task、chapters.retry_chapter_simplification_task、analyze_chapter_draft | 后台首交、重送、冲突、换 Worker，区分排队、重放和实际领取 | 精简、草稿及接续已接入 | Phoenix 验精简交接、取消。按 task.id、合规 request.id 查 receipt.reused 与 task.execute，重送不代表新执行。草稿及重试见 05 | 02、04、05 跨进程交接、并发及恢复 |
| P2 共享执行，精简和正式章经 TaskWorker、ExecutionControl | 结构不符备用发送、技术重试与拒绝，核对实发、已收、未知、复用及实际停因 | 模型与执行决定已接入 | 内存按调用查 llm.token_count.*、workflow.reason，回环 OTLP 按 task.id 查 task.recovery、task.receipt。缺失用量不可算零，费用另查 | 03、06、07、09～13 依实收与工具反馈查重复计量、迟到及停因 |
| P3 章节与拍摄宿主，chapters.analyze_chapter_source、directing.create_division_task | 分段并行、批量与非 Harness 操作，核对局部成果、定向修正与累计 | 章节代表路径已接入 | 回环 OTLP 按任务和同链 output.schema、output.location、output.outcome 对照 output.adoption。交付按合规 request.id 查 receipt.found、receipt.reused（34）。不能外推拍摄批量及并行汇合 | 02～05、20～31 首笔调用及汇合后重读 |
| P4 实验室，session_transport.send_bound_turn、compact_bound_session、subscribe_bound | text 试模、直接聊天、多模态断流、压缩、工具转后台，区分当轮结束与独立任务 | 流式与工具转后台已接入 | 内存按合规 turn.id 查 stream.outcome，回环 OTLP 按 tool.call.id 对照独立 task.id。压缩、重连另验 | 08、09、37 流事件、重连快照和任务回执 |
| P5 画布助手，session_transport.answer_bound_turn、chat_sessions.decide_assistant_proposal | 主答、Skill、专业委派、复核、预演、等答重开与批准，核对是否真正执行 | 工具、技能与委派已接入 | 内存从 turn.id 沿父子关系查 tool.call.id、skill.id、skill.outcome、specialist.role。建议返回不证明批准或执行 | 10、11、38 决定后重读动作和下一轮输入 |
| P6 旧入口与替代，原实验 variant、candidate_requests → 当前正式章默认分析与受限续办 | 对比旧参数拒绝和有效默认请求，旧角色图片生产转演员档案照及定妆照 | 旧实验已退出，正式分析已接入 | [旧实验退役](../agent-execution-cutover/evidence/11.md)按 HTTP 422 与当前任务回执、实收对照。有效任务同 P3，拒绝不保证有任务号。人物替代按 task.id、person.action 查，见 32 回环 OTLP | 18、19、32、41 复查实际可受理范围，不重开旧开关 |
| P7 [标准流程](../../backend/app/standard_workflows/) assemble、completion.conclude | 直接执行确定性分支、合流、局部阻塞、复用和先查回执 | 基础图已接入，业务迁移另验 | 内存按同次 Trace 内 workflow.node、workflow.dependencies、workflow.received、workflow.recovery 查分支。无跨进程或持久回执证明 | 14、15 运行基础图，不虚构模型、库或 Worker。S02f.2、.3 接入后复查 |

**补前对照（仅指 2b45e80eb）**　正式章 POST `/api/v1/studio/chapters/{chapter_id}/analysis/tasks` 可提交并接续。[受理路由](../../backend/app/api/v1/routes/studio/chapters.py)与[导出筛选](../../backend/app/observability.py)比对，当前仅有精简、章节精简重试和草稿分析路由，任务筛选仅含精简及草稿分析。[Worker](../../backend/app/task_worker.py) 只给精简装配模型回调。静态确认缺口，未凭空白记录判定无调用。02 用同一正式章入口和[合成查证场景](../../backend/tests/agent_validation/test_feedback_search.py)核对实际交接。

### 独立复现与首败定位

[19 票](issues/19-shared-handoff.md)在 37a976650 上复核，随后同步 e11a63fda 和 687571bae 复查交付、任务交接及人物替代。按[本地联验](../../deploy/phoenix/README.md#后端独立联验)准备干净 backend，串行执行下列命令。仅第一行需要独占已确认的本机 Phoenix。其余使用临时回环接收端或进程内导出，不能在 Phoenix 中回查。只用获准合成材料。

```sh
python -m unittest tests.api_phoenix.Reception.test_handoff tests.continuity_phoenix.Continuity.test_cancel
python -m pytest -q tests/agent_validation/test_cutover_switches.py::test_formal_policy
python -m pytest -q tests/stream_tracing.py tests/tool_tracing.py tests/skill_tracing.py tests/delegation_tracing.py tests/delegation_background.py
python -m pytest -q tests/workflow_tracing.py tests/workflow_recovery_tracing.py tests/decision_tracing.py
python -m pytest -q tests/model_tracing.py tests/usage_tracing.py tests/takeover_tracing.py tests/output_tracing.py tests/delivery_tracing.py
```

1. 先保存版本、时间窗、公开任务或轮次编号及首个异常状态。旧任务从 `GET /api/v1/film/tasks/{task_id}/status`、`/result` 查原回执，勿重发取证。按上表在对应接收端筛选，Phoenix 可查 `/v1/projects/jellyfish/spans`，核对时间窗与分页，再按 Trace ID 和父子 ID 区分原执行、复用和新尝试。早期回执可能没有父级，保留期、采样、批量延迟与丢弃也会造成空查。
2. 从首次不同的受理、领取、实际请求、模型返回、工具反馈、校验、采用依次定位。先用回环实收核对次数与输入，再看模型层单次用量，勿与 HTTP 或任务合计重复相加。HTTP 成功后仍可能校验拒绝或基线变化未采用。工具循环用调用号对照下一次实收，分支按依赖判断，勿按到达时间拼接并行任务。只保存差异结论，省略、不安全或截断的字段不可推断。
3. 开关与故障对照见 17，在独占环境执行 `python -m unittest tests.export_failures.Isolation.test_matrix tests.export_failures.Isolation.test_rejection tests.export_failures.Isolation.test_reload`。以精简和流式轮次的关闭组对照显式禁用、正常开启、缺依赖、配置错误、断连、拒收及重载，比较业务结果、实收次数、退出与资源。其他宿主未逐项注入。结束后按[手动调试](../../deploy/phoenix/README.md#隔离环境手动调试)停止两个进程、撤销临时端点、停止 Phoenix 并普通重启。保留专用卷。41～49 负责同版复核，48 首次人工看界面。

## 十一类存量业务

| 业务与在用入口 | 代表场景与待辨认区别 | 公共引用及专项归属 | 证据强度 | 负责票与复核点 |
| --- | --- | --- | --- | --- |
| S06b～f text.create_idea_task、create_text_optimization_task、create_text_consistency_check_task、精简及草稿与正式章分析 | 创意、编辑修复、分类、全文身份、故事角色、指代、事实特征、综合核对及大纲，区分选段、补查、跨段、拒绝、局部采用与保存 | P1～3，专项样本已补 [20](issues/20-chapter-scope.md)、[39](issues/39-chapter-diagnostics.md) | b3eb2a395、f326e2985，创意候选、精简与稿件隔离，接管不重发首段。80 首败在 Reading 校验，F637 全文已采用但目标未完成 | 优化、一致性检查与修复缺独立实收，S01b.3 复核。事实判断交 S06g，一键分析交 S02f.5 |
| S04a/b chapters.analyze_chapter_source、identity_proposals、create_project_identity | 跨章授权查证后更新候选，对照实际提供资料和正式应用，排除普通浏览 | P2、3，专项样本已补 [25](issues/25-project-evidence.md)、[39](issues/39-chapter-diagnostics.md) | f326e2985，第二笔才含获准摘要及项目人物。试算未写，称谓确认重放只新增一次 | 仅验授权样本，未据摘要推断大纲撤权。查证权限变更时复核 |
| S07 两类章节分析的 script 范围 | 既有规则、模型给规则、直接转换，核对原文映射、覆盖、保真、场界等待、修正及采用 | P1～3，专项样本已补 [26](issues/26-script-conversion.md) | 9db9bd4a4，规则转换零调用，混合稿两笔，漏行局部修正。待答采用 409，答后重读可回查原文 | 规则标记可并存。S02f.2、.3 接入调度和恢复时复验 |
| S08 chapters.generate_plan_direction、save_shooting_plan、directing.create_shooting_check_task | 要求与本次建议分列，核实导演统筹、专业候选、相互核对及采用 | P2、3，专项样本已补 [27](issues/27-professional-design.md) | 2b2afd53a，摄影受阻后协调产生候选，原任务保存 409，复核任务保存生效 | 未外推独立拍摄检查入口。S01b.3 核实缺证入口，组合生成和局部接续交 S02f.6 |
| 章节画布与工作台 chapters.submit_storyboard_division_analysis、extract_storyboard_object_batch、organize_storyboard_objects，directing.preview_division、apply_scene_object_candidate | 划分复用或补查、逐场提取、线索补查、统一整理、预演与应用，失败后核独立保留成果 | P2、3，专项样本已补 [28](issues/28-scene-division.md)、[29](issues/29-object-organization.md) | a42079494、04e802773，补分类后划分 429，重试复用检查点。三场部分失败只整理两场，重试仅重提失败场。另核预演与应用复用数 | 独立工作台建议仍未保存。升级副本旧任务退出不覆盖现行草稿。替换时由 S02f.7 复核 |
| S09a chapters.generate_chapter_storyboard、answer_chapter_storyboard、confirm_storyboard_review，directing.submit_storyboard_production | 草案结构、拆合、独立审查与修正复查，片段绑定参考，规则拼接与 Agent 编写、审查与采用分开 | P2、3，专项样本已补 [30](issues/30-storyboard-review.md)、[31](issues/31-segment-prompts.md) | 04e802773、4cd128aaf，合法修正四笔、拒绝三笔。拆合另核结构。双道具按片段绑定，规则草稿零请求，选卡批准后重读 | 拆合限本地结构样本。未穷举单段多图，交付见 S09b，媒体变化交 S10b |
| S05a generation_tasks.submit_actor_portrait、recover_portrait_delivery，character_looks.generate、derive、confirm_regeneration | 候选未建档、补图、新建、局改、衍生、换角重制、找回与明确选用 | P2、6，专项样本已补 [32](issues/32-person-images.md) | f9965e37f，五笔图片，按创建号找回。局改未自动选主图，衍生复用文件，重制按新演员和原造型顺序取参考 | 选用及衍生零新增生成。场次选用另见 S05b，引用阻塞变化交 S12b |
| S10a generation_canvases.compile_canvas_card、precheck_canvas、submit_canvas_run、run_canvas_check、run_check_batch | 试拍、镜头卡与生成卡、提示词更新、预检、单卡与集中提交，区分受理终态、验收建议和实际优化 | P2、3，专项样本已补 [35](issues/35-canvas-generation.md)、[36](issues/36-canvas-acceptance.md) | 00ca321cd、4f6027db0，单卡与集中各一图，参考顺序与像素相符。验收固定历史备选，手改未生成，第三次提交才实收新提示词 | 集中仅一项。视频与多项竞争缺本组实收，S01b.3 复核，实际交付后制作交 S10b |
| 助手与实验室 session_transport.send_bound_turn、bound_snapshot，lab_chat.lab_stop、chat_sessions.reapprove_canvas_generation | 查证及工具裁剪、审批后动作、主回复与独立任务、停止恢复 | P4、5，专项样本已补 [37](issues/37-lab-dialogue.md)、[38](issues/38-assistant-approval.md) | 8a5938033、04e802773，摘要与工具回读对照下一笔实收。主答后后台精简独立执行。预演未写，通过后等答续接，重复答复未增请求 | 图片及审批用原生内存，后台另验跨进程。快照重开未模拟进程重启，双向调用交 S02f.4，正式助手交 S11 |
| S05b 已合入，character_looks.generate、choose_image、recover_look_delivery，chapters.save_shooting_plan | 普通换角零生成，主动补图后切场，迟到结果找回、逐图采用与场次重开 | P2、6，专项样本已补 [33](issues/33-scene-looks.md) | 4ba1c64c0，两场换角后找回原演员迟到图，明确选图只改第二场。主动正面和补侧面各一笔，换角、选用零新增 | b388f1d94 已含 34～40、56。局改重制、撤权及部分失败补交不据本组重判，选角规则变更再验 |
| S09b 已合入，chapters.deliver_first_shot、add_plan_shots、apply_prompt、get_increment_receipt | 首次、增量、同号重放、丢回执、局部续交、关联保存回滚，区分交付与实际生成 | P3，专项样本已补 [34](issues/34-canvas-delivery.md) | 3fe9398f4，首交丢响应按操作号重取，异参 409。注入回执失败两侧回滚，同号补一位置，增量重放修订只进一次，交付零模型和媒体 | 920030786 已含 58～64、69～70。未逐类复跑增量、并发权限或删除竞争，交付规则变更再验 |

### 存量证据的使用范围

[40](issues/40-existing-handoff.md) 在 `04e802773` 汇合。各行版本对应链接内的独立样本，通常以回环实收、业务重读和进程外 OTLP 交叉核对，例外见各行。已核仅限所列区别，缺证项仍待验。共享模型、工具与执行只查一次，沿用[公共交付](issues/19-shared-handoff.md)。S05b 与 S09b 沿用[联合审查](../shooting-plan-canvas-delivery/evidence/joint-casting.md)的历史限制。

- 章节按任务回执的 `task.id` 查执行及核对结果，待核关系不得计为已用关系。另按本次 PATCH 请求查 `outline.adopt` 与 `outline.summary_formal`，对照正式章重读。位置 2 含人工修改，位置不证明逐字采用，也不假设保存与分析共用 Trace。
- 拍摄方案按摄影任务查 `design.status`，从复核任务的 `design.coordinated_from` 回到受阻任务。分开看要求、建议和协调方法，再用各自任务号对照 PUT 状态与方案重读。
- 无实收样本留待验。受限正文、非安全编号及超限列表按各票规则省略。若业务已发生而记录缺失，先查当前入口与导出白名单，再用独立接收端对照采样、进程退出和导出故障，无法区分时保留未知。公共缺失交 S01b，专业差异交功能票。未合入的新编排见下表，不能沿用旧入口结论。

## 集成版入口复核

[41](issues/41-version-scope.md) 在 `afd15f49a` 核对上述七类入口和十一类业务。相对 40 验证的 `04e802773` 只改交接文档。修复后以 `03064320e` 为后续代码版本，沿用上表的适用证据与限制。下列差异均在 chapters 路由，沿 API 的 HTTP 模板查同链 task.execute，再按任务号对照公开回执。批量请求不能按最后一项任务号检索。

| 入口与归属 | 差异与证据 |
| --- | --- |
| P1、3 start_chapter_batch、retry_chapter_batch | 补收 analysis-batches 及其 retry。两章暂停一章再换 Worker 恢复，四次实收，两个任务均可回到受理请求。retry 走同一草稿任务，独立重试请求尚未实收验证 |
| P3 extract_storyboard_objects、organize_storyboard_objects、retry_storyboard_object_organization | 补收 objects、object-organization 及其 retry。单场线索为空仍提取，两个任务共用提交。手动整理中间批 HTTP 400，重试只发送失败成员，子任务关联重试请求 |
| P3 generate_chapter_storyboard | 补收 generate。两场受理、一场阻塞、一场未选，四次模型实收，两个任务关联生成请求。重放返回原任务。答复与复核不由该样本证明 |

后续更换采集、过滤或任一宿主后，按 41 的独立命令重跑受影响样本，记录新提交与差异。42～48 各按原票补验，49 汇总。下节的功能交接点继续适用。

## 增量功能交接

在 `a2b7add37` 核对入口。仅由实际改变执行边界的功能票记录差异，其他票引用同一行。公共传播、采集限制与重复回调归 S01b，业务独有的结果和停因随功能补充。只改按钮文案或布局无需跟进。精简成功链路沿用 P1、P2 和 01 的用量证据，无需再包一层。剧本场界答复是否解除特定分段阻塞则需 S02f.3 对照已有校验结果，公共调用成功不足以判断。

**退出示例 P6**　[旧参数检查](../../backend/tests/agent_validation/test_cutover_switches.py)与[联验入口](../../backend/tests/simplification_baseline.py)保留拒绝对照。旧实验分支不再装配专属回调。[Worker](../../backend/app/task_worker.py) 保留共享任务交接，线程观测仅用于精简，ScriptStopHandler 仍负责业务停止。02 按补前对照核默认分析和续办，19 对照实收与导出排查旧包装残留和重复回调。替代链路见 P6 与 41，旧结果仅供定位。

### S02f.2 复现交接

本版 P7 只有[确定性结束样本](../../backend/tests/standard_workflows/test_completion.py)可作起点。以下均待功能接入后在其实际提交复核，记录版本及可重放的合成条件。跨进程按请求、任务、领取批次和步骤关联独立导出，业务只看回执、回环实收和正式重读。

| 原票与入口 | 操作与首次核对点 |
| --- | --- |
| [11](../standard-workflow-feasibility/issues/11-progress-and-stop.md) 流程结束判断 | 同一必要核对分别返回候选、工具成功、核验成果、等待和失败。核对首次增加有效依据或解除依赖的位置，目标满足即停，另查正式采用。确定性组无模型 |
| [25](../standard-workflow-feasibility/issues/25-stalled-lookup.md) 剧本转换 Worker | 让回环提供方连续空查或重复旧依据，逐轮对照反馈、剩余额度、未解缺口和停因。加入有效新依据后只重核获准缺口，重读独立成果 |
| [32](../standard-workflow-feasibility/issues/32-cross-process-resume.md) 跨进程接续 | 对照双场无中断组，在已收、已回未记齐、首场已核分别中断。新 Worker 先核回执与执行权，查已核复用、剩余实收、一次结算及章节未自动采用 |
| [47](../standard-workflow-feasibility/issues/47-maintenance-comparison.md) 新旧转换入口 | 同初态、同新增必要核对、同第二场故障，改变回执落点。从可见症状回查受理、选段、汇合、答复、重试，列出首个不同决定及推进者，分开实测与推断。维护收益不依赖追踪 |

### 后续功能接手

以下入口按职责定位，版本以各行功能首次获准接入的提交为准，替换时同时记旧版与新版。当前均观测待核。接手者用同版合成样本复查下列区别，在原交接处附业务证据与独立观测范围。仅有业务证据时保留待核，无需逐票启动 Phoenix。

| 版本与接手入口 | 复核动作与区别 |
| --- | --- |
| S02f.3 剧本转换与采用 P3、7 | 双场分批，第二场待答后续办，核首场复用、场界解除、汇合与逐场采用 |
| S02f.4 助手与流程互调 P5、7 | 分别从两端发起同一委派并尝试回调，核实际接手、递归阻止和返回 |
| S02f.5 一键分析 P3、7 | 同稿带已有专项成果，按届时确认的范围核实际调度、复用与未完成项 |
| S02f.6 拍摄方案组合生成 P3、7 | 两专业一项失败后续办，重读依赖项与独立保留项，核实发范围 |
| S02f.7 编排退出 P6、7 | 同稿同故障对照旧版与替代版，查旧入口和回调退出、接管者及重复发送 |
| S06g 剧情事实分析 P2、3 | 合成稿缺一处依据，核提取、反馈、按需补查、完整性停因和局部采用，观测不判真伪 |
| S10b 已交付镜头制作 P3 | 交付后主动制作一镜，对照引用、媒体实收与终态，分清交付和生成 |
| S11 正式助手 P5、7 | 同一委派分别拒绝与授权后重开，核许可范围、流程接手、恢复与实际动作 |
| S12b 关键文件引用 | 用安全标识分别提供可用与失效引用，核执行、采用或交付的阻塞位置与已有回执，排除普通文件维护 |
