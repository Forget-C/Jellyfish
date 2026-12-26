# 受理与调用清单

[第 01 票](../issues/01-entry-baseline.md) · [版本交接](01-version.md) · [实测记录](01-replay.md)

基于 84d3d6fc1 静态核查。下表的「界面」指找到产品页面到接口的调用，「API」指已注册且有业务实现、未找到当前页面发起该组合。两者均属于默认代码路径，仍须满足身份、模型、阶段、版本和目标条件。表中分支表示可能发生的外发，不代表已实收或通过浏览器验收。未以生成客户端、旧测试夹具或仅有任务名认定可达。

路径相对仓库根。后端简写以 `backend/app/` 为根，C 指 `services/chapters/`，D 指 `services/directing/`，R 指 `api/v1/routes/studio/`，W 指 `task_worker.py`。页面相对 `front/src/pages/aiStudio/`，T 指 `project/ProjectWorkbench/tabs/`。表中章节接口在 `R/chapters.py` 的 `storyboard-drafts/{draft_id}` 下，工作台接口在 `R/directing.py` 的章节或场次下。

## 共同执行依据

- 章节组按任务种类且目标前缀为 `storyboard_` 匹配 ChapterBudget。下表的「次/秒」是源代码声明，实际时间还取 Worker 上限与既用量，不能当作现场余额。章节受理要求文字模型工具能力，即使某一步只请求 JSON。见 D/task_budget.py:34–45,181–191,243–264，services/task_service.py:212–224,275–284，W:390–425。
- 工作台 `directing_chapter`、`directing_sequence`、资产和外貌均不匹配上述章节预算。Worker 默认单请求 120 秒、执行 1800 秒，应用设置可替换。交互工作台使用 ExecutionBudget 计时。W:127–136,773–869,2056–2090，D/storyboard_harness.py:49–84。一次性任务按版本化输入、模型快照、原请求回执运行，受理时按目标决定是否互斥。见 services/one_shot_tasks.py:24–123、services/one_shot_agents.py:198–284。
- Worker 经 `build_langchain_chat` 和 `text_dispatch` 核权，普通同步业务进入文本线程池，交互 Harness 回到事件循环。仅有发送前核权无法证明已执行共享预算预留和结算。W:806–855 的 reserve 分支限 SCRIPT_SIMPLIFICATION，services/llm/task_dispatch.py:171–242。表中「一次性 JSON」指 OneShotAgent 经 D/ai.py:219–304 直接 invoke，无业务工具，按结构和业务校验可追加纠错请求，单次函数调用通常至多两轮，递归补查另计。
- 可恢复证据区分任务回执、Task.result、storyboard_interaction、草稿和正式画布。仅持有任务号不等于模型已发送、已采用或可从任意断点恢复。章节可从 R/chapters.py:603–648 重读草稿和场次进度，工作台可从 R/directing.py:177–250 查回，普通任务经 api/v1/routes/film/task_status.py 查回。页面定位见 components/taskCenterMeta.ts:21–25。

## 划分、解释和整章检查

| 发起与受理目标 | 载体、外发与反馈 | 采用及重开依据 |
|---|---|---|
| 界面 directing/StoryboardDivision.tsx:175–179，analysis，R/chapters.py:679。划分阶段，草稿 ID 加修订 | directing_divide → storyboard_division，6/180。C/draft_analysis.py:37–92 冻结原文、解释及已有理解。缺分类范围时在原任务调用 C/analysis.py:768–787，复用 completed，完整时跳过。一次性 JSON 同时给出场次、说明、拍摄解释与线索。单缺口可局部补，必要时再查全章，见 D/ai.py:332–340、D/division_coverage.py:68–111 | W:996、C/storyboard_generation.py:1110、C/draft_analysis.py:180–267 查回可核对范围。补分析进度与划分候选分开，保存另走 R/chapters.py:634。未知请求重提须对应原任务 |
| API division/tasks，R/directing.py:357，章 ID、源版本及当前场次版本 | directing_divide → directing_chapter，一次性 JSON，未置 storyboard_division，故不触发章节补分析和该覆盖修复。D/division.py:40–61 | 按分析任务查看，预览、保存、版本历史与回执分开，R/directing.py:309–343 |
| 界面 directing/StoryboardNoteExtraction.tsx:28，note-extraction，R/chapters.py:737 | directing_note_extract → storyboard_note_extraction，5/120。配置阶段同修订所选说明、标题与相关句，一次性 JSON，校验出处与冲突。C/storyboard_note_extraction.py:52–106 | 草稿内逐条核对解释候选，非划分附带生成。按任务和原文版本查回，保存走 context |
| 界面 directing/StoryboardNotes.tsx:53，notes，R/chapters.py:727 | directing_shooting_check → storyboard_notes，6/180。草稿全文及采用、委托项，一次性 JSON，报告核验出处 | 同草稿、同原文版本读最近报告，另选建议写入解释。C/storyboard_context.py:383–425 |
| API shooting-checks/tasks，R/directing.py:56–95 | directing_shooting_check → directing_chapter，按版本读章原文、准备项、解释，一次性 JSON。兼容旧请求布局重放，D/shooting_preparation.py:132–155 | 最新或指定检查报告，解释另存，不启动新检查 |

工作台两条 API 的现成回归入口见 `backend/tests/directing/test_chapter_task_migration.py:60–145`，含重复、版本变化和旧回执。

## 线索、对象和整理

| 发起与受理目标 | 载体、外发与反馈 | 采用及重开依据 |
|---|---|---|
| 界面 objects 和 object-batch，R/chapters.py:763,805；directing/StoryboardReferenceEditor.tsx:127、T/StoryboardGeneration.tsx:241,565 | 条件性前置 directing_chapter_clues → storyboard_clues，6/180。无输入跳过，同依据复用，缺失项一次性 JSON，特选制作建议批次跳过。C/storyboard_objects.py:158–174,249–264,359–394 | 同草稿 clue_task，按场次证据加入后续输入，失败时仍可读取 retained_clues。W:796–805,950–956 |
| 同上，单场、勾选多场、指定建议、失败场重提 | 每场独立 directing_object_extract → storyboard_objects，5/120。按场次键、选中状态、上一任务及请求 UUID 固定，一次性 JSON 核对摘录、成员和重提匹配。批次视条件绑定 operation_root，不能假定每个任务独享新预算。C/storyboard_objects.py:209–264,339–395 | 分场候选、旧候选回退及人工来源补充，W:956–965，C/storyboard_objects.py:266–302,397–430。候选编辑和跨场采用见 R/chapters.py:550,827 |
| API objects/extractions/tasks，R/directing.py:120–157 | directing_object_extract → directing_sequence，独立场次的一次性 JSON，无章节线索和整理派生，D/scene_objects.py:355–356，W:965 起 | 按 task_id 查候选、丢弃、应用，按对象另选资源。参见 backend/tests/directing/test_storyboard_basis.py:61–76 |
| 随提取派生，或界面 T/CrossSceneObjects.tsx:177 主动 object-organization，R/chapters.py:790 | directing_object_organize → storyboard_organization，12/300。单场且无其他对象来源跳过派生，主动按全部或子集与原成员任务核对。C/storyboard_objects.py:304–357。W:871–917 运行 C/storyboard_batches.py:168–211,266–378，按批一次性 JSON、预演、缺引文或遗漏时可多轮 read_organization_scene 并缓存，再判断修正是否有进展 | 按成员和形象预演、受保护项及未完成范围交付，C/storyboard_organization.py:623–679。检查点在 storyboard_interaction.organization，撤销和采用见 R/chapters.py:772,827 |
| 界面 T/StoryboardGeneration.tsx:638,652，object-organization/{task_id}/retry，R/chapters.py:797 | 失败线索或整理另建关联任务。C/storyboard_generation.py:416–429，services/task_service.py:366–386。整理按 failed_batches 重试，stop_reason 为真即设置 budget_extension，有根时增加 operation_extensions | 复用已完成批和原成员来源。此处存在自动追加，不能据此认定用户已明确批准增加额度 |

## 分镜、待答和交付

| 发起与受理目标 | 载体、外发与反馈 | 采用及重开依据 |
|---|---|---|
| 界面 T/useStoryboardSubmission.ts:32，generate，R/chapters.py:626；按勾选场次、前场承接及制作条件 | 每场 directing_storyboard → storyboard_draft，交互 Harness，30/600。无承接许可或尚未就绪不进入该场推理。C/storyboard_generation.py:439–465,739–751,789–925。原任务耗尽后关联重提可置 budget_extension，需单独核对 | 按草稿 task_ids 分场保留候选，待答 answer、确认 review、stop 见 R/chapters.py:618,648–662 和 T/StoryboardGeneration.tsx:466,1077,1123。C/storyboard_generation.py:1133,1213–1241 直接处理原任务，确认可唤醒后场，不走工作台卡片解释 |
| 章节 revise，R/chapters.py:610，原场次任务与草稿修订 | C/storyboard_generation.py:1243–1257,1369–1450。describe、split、merge、reorder、scene、design_only、retime、change_model 按依据派生任务。带 chapter_candidate 为局部 8/180。restore、appearance 为本地处理。backfill 的 confirm、reject、repair 区分，续修另发任务，C/storyboard_backfill.py:144–206 | 保留原任务和候选回退依据，更新目标场及受影响承接。交付检查和 deliver 另行受理，R/chapters.py:663–678、C/storyboard_delivery.py:304–325,466–482。组装、保存及轮询不新增模型请求 |
| API 新场次画布 storyboards，R/directing.py:160，interactive=true | directing_storyboard → directing_sequence。仅 complete 且需 basis_token，制作模型如提供则须满足视频能力，D/scene_storyboard.py:128–132,501–525。走交互 Harness | 满足 passed 且未要求再确认时按初始修订尝试首存，冲突、警告、指定修复等留候选，保存失败另记。D/scene_storyboard.py:963–994，backend/tests/directing/test_interactive_storyboard.py:21–111 |
| API 新建默认 interactive=false，或已有 canvases/{canvas_id}/storyboards 重提，R/directing.py:194 | complete 或 faithful，制作模型可为图片或视频，已有画布拒绝交互。D/scene_storyboard.py:187–193,501–511、core/contracts/directing/scene_storyboard.py:18–29。W:1043–1053 经 services/script_processing_worker.py:6–10 直接调用 D/ai.py:219–304,352–356，可纠结构、按需再请求制作组织，无交互问答工具 | W:1110–1137 保留候选，已有画布仍走 diff、receipt、apply、restore，R/directing.py:252–286。无依据将非交互创建解释为首存授权 |
| API 已成功任务后 storyboards/{task_id}/production，R/directing.py:168 | 原交互任务已保存设计、未配置制作模型、待视频，核准当前画布版本和依据，另建 directing_storyboard，带 production_plan_source。D/scene_storyboard.py:528–582 | 原画布上复用保留设计，补制作规划、提示与审查，再按交互应用规则核对。不得计作原任务仍运行 |
| 界面 directing/SceneStoryboardCheck.tsx:99–103，已保存画布 continuity-check/tasks，R/directing.py:219–233 | directing_storyboard_check → directing_sequence，版本化一次性任务，D/scene_storyboard.py:90–126，独立审查 JSON，无待答工具；可按目标修正、复查，W:1587–1658 | 当前文档指纹与审查依据、任务报告和修正候选，需核对应用。见 directing/SceneCanvasWorkbench.tsx:114–119 |
| 界面 directing/SceneStoryboardReview.tsx:157 及 API storyboards/{task_id}/retry，R/directing.py:211,235 | D/scene_storyboard.py:194–268,478–499,612–732。按原任务及失败点区分结构修正、整份重做、制作、提示词、审查、定向修复或指定方案，重读 retry basis。各组合须符合当前状态，页面按钮不能证明全组合可达 | 新任务关联父任务，复用原检查点、候选及目标身份。既有内容和需确认的重试仍走差异应用 |
| API 工作台绑定会话 chat_bound_answer，R/session_transport.py:111–123，services/chat/commands.py:76–77 | 仅 directing_sequence 的交互分镜，session_id=turn_id=任务 ID。明确答复交 TaskService；带意见的卡片可在 HTTP 请求内另建客户端，无工具，按原模型快照非流式 ainvoke，20 秒，SDK 重试 0，发前复核卡片，解析失败回澄清。D/storyboard_dialogue.py:24–124，D/storyboard_confirmation_feedback.py:33–76 | answer、clarify 只读，revise 可恢复原任务，expand 先生成新卡。原任务的 feedback_receipts、answers、pending 和事件游标供重放，重复 ID 异内容冲突 |
| 同一 API，原任务已失败的建议卡 | D/storyboard_dialogue.py:126–175。意见仍可独立外发解释；拒绝无意见不发解释。局部 revise 满足条件可转交 retry_storyboard 新任务，扩大至整份重做只提议 | failed_suggestion 记录关闭或重新生成建议，回执可指向新 turn_id。解释、失败任务、新重试分列，不能把后两者归作同一次请求 |

交互与内部请求分解如下，所有步骤按实际触发计量。

- D/storyboard_harness.py:49–86,139–166,220–256,280–365 加载四项技能，起草禁用工具。决策阶段按能力开放 read_storyboard_issue、repair_storyboard_issue、ask_storyboard_question。结构修正、缺主体和决定的保存位置见 W:1263–1524，Task.result 与 storyboard_interaction 存草案、pending 和 resume，不能把 Agent 内存检查点当作持久恢复。
- 制作冲突与重新规划见 W:1140–1254，分段提议和边界纠错见 D/storyboard_production.py:179,238。逐段提示及修正见 D/storyboard_prompt.py:110,143，按输入指纹恢复见 W:1525–1584。草稿审查、定向修复与复查见 D/storyboard_review.py:16,87、D/storyboard_repair.py:69 和 W:1720–1853。模型每次实际调用另计，确定性校验、无变化片段复用与保存不能折算为模型调用。

## 资产与一次性文字

界面 assets/components/ResourceEditorDrawer.tsx:918,1141,1361 和 ResourceAnalysis.tsx:37–77 调用 R/entities.py:90–104。按实体 ID 读取其项目或库作用域并核执行权限，锁定现有实体，固定 description 和可选 context，按 `{类型}_image:{id}` 防重与忙碌保护，见 services/studio/entities.py:36–49。以下四项均为默认 UI/API 代码路径，项目和库分别需要对应类型的实际实体。界面有图源、编辑状态等条件，不能推断所有副本可编辑。

| 实体 | Worker 种类 → 目标类型 | 反馈、采用、恢复 |
|---|---|---|
| 演员 actor | script_character_portrait → character_portrait_analysis | CharacterPortraitAnalysisResult，演员候选字段 |
| 场景 scene | script_scene_info → scene_info_analysis | SceneInfoAnalysisResult，场景候选字段 |
| 道具 prop | script_prop_info → prop_info_analysis | PropInfoAnalysisResult，道具候选字段 |
| 服装 costume | script_costume_info → costume_info_analysis | CostumeInfoAnalysisResult，服装候选字段 |

- services/one_shot_agents.py:258–279 和 chains/agents/base.py:243–285,296–334。四类共用结构化 Agent，无业务查证工具。工具能力不足直接走普通输出，结构化结果缺失、无效或普通异常可转普通 run 再请求并解析，DispatchStopped 上抛。每次实发都需单列。按任务查回、逐项核对到本地表单，正式保存另行完成。
- 界面 assets/components/AppearanceCandidateDrawer.tsx:323、CandidateAssistance.tsx:38–39，R/generation_tasks.py:183–207。项目 × extract、optimize 分别指向 appearance_text 和项目 ID，库 × extract、optimize 分别指向 library_appearance_text 和租户 ID。无需已有演员，限选定文字 1–8000 字，按项目 create 或库 execute 核权，默认模型须支持非流式文本。services/studio/appearance_assistance.py:21–67。四组合均为 text_chat，W:778–780,1855–1877,2021–2042 与 canvas_node 共用冻结模型和发送器，直接 ainvoke，无工具，空文失败。按请求回执及 Task.result.text 回看建议，单独决定采用。候选制图、归档、交付及媒体重试见 R/generation_tasks.py:106–179，独立计量。
- 章节原文「优化」由 chapter/components/ChapterRawTextEditorDrawer.tsx:1930、api/v1/routes/text.py:52–65 进入 script_optimize 限定修复，归 S02e.3。实验室、画布文本与检查按各自目标归 .5/.6，W:775–780,921,1879。未由同名任务推断助手已具备发起权限，未核实的上游轮次、诊断探测与各类真实外发仍待独立举证。

## 状态复核与边界

- **默认可用**。以上表列接口均有正式代码路径。API 特有组合尤其包括工作台划分、整章检查、场次对象提取、新建与重提、补制作和绑定卡片意见。当前页面仍保留场次画布审查、差异应用和部分重试。未将生成客户端声明当作页面按钮。
- **仅旧实验可用**。未发现本批必须通过旧实验开关才能发起的合法目标。services/task_service.py:256–268 的 JELLYFISH_SOURCE_AGENT 与 D/task_budget.py:27 的 SOURCE_VARIANT 属章原文分析，不能借此证明划分补分析或工作台已接入共享控制。
- **已替代和退役**。旧工作台页面路由与跳转变更见提交 66b36f118（父版 95959796e，未实测该父版），现有章节画布与场次媒体编辑分开。旧场次专业设计、编译、固定生产记录、旧审查修订及镜头旁路已撤公开路由，证据见 backend/tests/directing/test_retired_routes.py:11–54、test_api.py:158–185。D/ai.py 中遗留 design、review 分支不能据此列作公开受理。旧无版本 script 和保存分镜检查快照见 W:785–791。
- **未合入和受阻**。S08 与 S05a.4 的规格发布提交分别为 9281b7214、3f8944da0。此版 C/handoff.py:22–36 只读检查已采用剧本依据，未定位到 S08 正式方案专业设计受理链，正式方案联验受阻，不能借旧草稿重分场代验。S05a.4 选角与造型流程未见对应新文字入口，R/character_looks.py:82–117,169–194 既有造型准备、生成、上传和派生单独保留，已合入的外貌文字辅助按上表计入。不得将规格发布视为功能可运行。
- **待证**。本清单未执行真实浏览器、受控提供方或同条件收紧对照。未验证的模式组合、权限与模型条件、备用和异常分支、助手上游及正式方案均不据静态路径签收。后续按同版实际实收补齐，旧内部模型替身仅作定位。
