# 06: 章节、原文与剧本

**What to build:** 章节维护者能按新建稿、已保存章及选段追溯每项操作，确认后续改稿、采用和答复分别影响哪份记录。（S02g.1 用户故事 3、5、12、28、44、60）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读清点五个操作，重点核对易遗漏入口 1、3、4、6、7。

**规格对照**　A-02、A-03

- [x] 分别核对创意生成、原文精简、一致性检查和原文修复的真实入口、执行者、结果、用户决定与写入限制，保留越界修复稿只读及实验室差异。
- [x] 在章节分析同一标识下核对现有综合入口、五项独立分析范围及剧本转换和局改。范围由章节解释，不增加任务类型或一键分析编排。
- [x] 原文精简单列原请求、实际输入、未保存编辑、公开增量、候选、采用与重开。区分当次输出与正式正文，记录原证据及待补项。
- [x] 核实答复、拒绝、补充授权、关联重试、草稿失效与任务结束后的读取者，列明当前分派和收尾位置、S02g.4 承接责任与退出条件。

## Comments

### A-02、A-03 · 固定版 be7f84d9e 只读核对

以下文件相对 backend/app/services。按 01 的五个 OneShot 键计数，输出版本均为 1。../api/v1/routes/text.py 的四个创建接口进入 chapters/tasks.py:56–211，one_shot_tasks.py 受理，task_service.py 冻结执行依据。../task_worker.py:834–902、995–1061 按键和输出版本取 one_shot_agents.py:194–198 的执行器，校验后经 finish 保存本次结果。task_queries.py 提供任务列表、状态、事件和结果，编辑器按目标和回执再读。执行累计、主体与归属核对见 chapters/{editor_usage,simplification,source_execution}.py、llm/{task_dispatch,execution_ledger}.py。四项编辑操作无工具权限，创意、检查和修复各限一次请求，精简最多两次。

| 键与调用者 | 目标与执行 | 结束后使用 |
| --- | --- | --- |
| chapter_idea · 新建稿 useIdeaGeneration | chapter_idea / draft_id，项目下按创意生成，_write_candidate → IdeaCandidate。关联重试核对原项目、草稿、操作及输入 | 作者挑选正文、修改或舍弃，本机保留 ideaWork。确认建章后按章读取，历史任务仍属原稿 |
| script_simplify · 原文抽屉 | 正式章 script_simplification，草稿或独立文本 text_simplification，_simplify → ScriptSimplificationResult | 见下方，实验室另有会话目标 |
| script_consistency · 原文抽屉 | 正式章 consistency_check，草稿或独立文本 text_consistency_check。script_operations.check_consistency 按提交正文及解释生成报告 | 作者选择问题、处理方式和意见供修复。检查本身不改正文。固定版检索 createTextConsistencyCheckTask、ConsistencyCheckerAgent 和 script_consistency，未找到独立实验室检查工具或页面调用，保留设计差异待联验 |
| script_optimize · 原文抽屉 | 正式章 script_optimization，草稿或独立文本 text_optimization。_verify_check 核对本人成功检查、归属、输入、报告及问题子集，旧缺检查号请求只可查回。script_operations.optimize_source → CheckedRepair | 无效稿失败。超出 repair_scope 时保留 outside_selection，清空可采用稿和摘要。task_queries.py:608 过滤，只有专用 rejection 读取按项目、章或稿、发起人、请求号、权限及版本重验后展示拒稿。正常稿也要作者复核依据后应用、另行保存 |

后三项以章号、项目配套草稿号或无绑定时的请求号为目标，独立文本仅确认服务受理分支。新建稿转正式后可重放旧请求，禁止以已建章号新起草稿任务。history.py:1037 建章活动检查列出检查、修复和草稿分析，未列创意或精简，不能推定统一阻断。

### 精简对照（入口 1、3、6、7）

1. front/src/pages/aiStudio/chapter/components/ChapterRawTextEditorDrawer.tsx:1854–1904 提交当前 rawText，含未保存编辑，先留 requestId 和 source。正式章与独立文本按输入判重，草稿按带归属请求判重。one_shot_tasks.one_shot_replay_receipt 比对 agent_request（缺省 agent_input），同目标原请求查回原号，改参 409。实际 agent_input.script_text 取提交文本，source_version 为该文摘要。
2. chat/analysis_tools.py:54–154 仅用本轮用户原文或明确指代的上一轮全文。simplify_script 在轮内直接执行，复用内层回执，无新任务。submit_analysis_task 按轮次和工具调用号派生请求号，目标 experiment_session / 会话号，绑定本轮模型，核对 accepted_tasks，追加实验消息，供会话恢复与任务详情读取，无章节采用。
3. **公开增量缺口**。one_shot_agents.py:50–57、196 未配置 public_text_field 和流式执行器，one_shot_tasks.py:192–200 不开启公开正文。Worker 的 append_public_text 分支不能证明精简已流式输出。当前读终态 simplified_script_text 与 simplification_summary。格式回退或技术重试受限，交付由 deliver_simplification 检查领取权、结果与回执。取消或失败不得拿片段采用。
4. 停机恢复见 task_service.requeue_simplification、Worker._recover_simplification。同任务保留截止和累计，已有答复重验，未决外发不得重发。正式章显式 retry 要求已结束、有依据、无未决，关联新号沿用原输入。再次发起取当前正文和配置。响应丢失后由本人重开核实原请求。
5. 抽屉:999–1028、1683–1744、1903、2158、2380、2559、3853 按目标、回执、原文与候选复核，改文后防误替换。候选可编辑，保存 condensed_text 与用精简稿替换本地 rawText 再保存 raw_text 分开。重开读取章记录和本机工作稿，任务详情仍为当次输出。
6. 原证据 .scratch/agent-execution-adapters/evidence/01.md A 为未绑定文本，201/201/409、一次非流式实收与重读，原 usage 空断言失败保留。另见 backend/tests/agent_validation/chapter_simplification.py 和 front/tests/chapterSimplification.browser.mjs。本次未重跑。10 票及 S02g.2 待同版实测公开提交、增量是否存在及内容顺序、Worker 交付与中断恢复、逐次累计、冲突失效、采用后正式正文及历史重开。

### chapter_analysis（入口 3、4、6、7）

- ../api/v1/routes/studio/chapters.py:881–910 分正式章 chapter_analysis / 章号和 chapter_draft_analysis / 项目、可选章号与草稿号归属摘要。后者冻结未保存稿，不建编辑记录。chapters/tasks.py:270–676 与 analysis_scope.py 对照授权区间、版本、缺口和身份位置。综合 first、update、selection、identity、full 分别处理首次、更新、选段、身份定位和整章。专项 classification 内容分类、identity_reading 身份解读、references 指代、story_facts 剧情事实（含定向补查）、outline 大纲分别设开关，按各自依据限制范围。分类 revise 校验前次任务，retry 关联旧依据，新预算重分析另授。无新增键或一键编排。
- analyze → chapters/analysis.deliver_analysis:678。正式章锁章核对依据，变化则 applied=false，符合条件才合入理解并保留人工决定。草稿走 _deliver_draft，source_execution.verify_draft_access 核项目和原章版本，history.verify_reading 保存时再验。改稿、恢复、目标移除后不能凭旧成功状态采用。history.py 调 invalidate_source，任务详情、章节理解、历史和抽屉分别读取当次结果与后来决定。
- script 转换沿用同键，正式章按版本与授权范围，草稿需既有分析。正式章另支持 rewrite 局改、semantic 核对、boundary 按原候选待定位置续办。交付仅标记候选或延期稿及 task_id，applied=false。history._adopt_script 保存时校验归属与版本，后续查看正式 structured_script。分镜划分草稿 draft_analysis.py 使用另一操作，不计入本键。
- 正式章交互由 Worker:511–520 暂停，原分析接口 decision → TaskService.answer_source:972–1061。核待答编号、运行状态、取消和依据，同答重放，冲突 409。answer、deny、unknown、refuse、defer 留决定并重排原任务。extend 部分批准更新缺口并继续等待，补足后重排。stop 或 reject 有可交付候选时可结束并采用，否则失败。revoke 不交付。等待中的 result 也会更新，不能当正式理解。
- analysis_batches.py:35–235 由项目旧章核对发起 identity_reading 草稿子任务，按批次与章节累计，control 经 control_batch_task 暂停或继续，progress 读停止原因、问题与用量，retry 排除失权、失效等并关联原任务。批次依据另核 batch_basis，不能据此推断通用串行工作流。

S02g.4 接回以上入口、专项准入、答复、草稿失效、批次、候选与保存，精简复用 .2。退出条件为同版验证各目标和历史读取、重放与恢复、越界拒稿和终态后采用，核清实验室差异，移除公共层对应分派及专项收尾且无旁路。并行分支尚未合入，联合后重查。仅源码与历史证据核对，未运行真实业务或新增测试。
