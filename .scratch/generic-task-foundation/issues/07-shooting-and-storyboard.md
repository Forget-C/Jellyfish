# 07: 拍摄、工作台与分镜

**What to build:** 拍摄业务维护者能核实逐场与批次工作的实际推进条件，辨别哪些失败可继续、哪些必须阻止后项。（S02g.1 用户故事 3、5、8）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读清点九个操作，重点核对易遗漏入口 3、4、6、7。

**规格对照**　A-02、A-03

- [x] 分别标明划分、拍摄检查、场记说明、全章线索、逐场提取、统一整理的发起方、目标、执行、交付与后续触发，区分旧工作台与仍在用的草稿或方案。
- [x] 对照线索失败允许降级、逐场部分成功后汇合和前序失败必须停止后项的条件。记录批次暂停、答复、拒绝、取消、失权、超时、删除及不能恢复时的实际收尾。
- [x] 分别追踪专业设计、分镜生成、已保存分镜独立审查。区分生成内部核对与另行发起，追到反馈、继续修复、自动保存、采用和冲突处理的归属。
- [x] 记录旧判断消费者、已有证据及缺口，说明 S02g.5 各操作接回和退出条件。内部处理步骤不另计操作。

## Comments

### S02g.1 只读盘点完成（A-02、A-03，入口 3、4、6、7）

固定 be7f84d9e，分支起点 471a04017 已含 01。下文相对 backend/app/services，C 为 chapters，D 为 directing，W 为 ../task_worker.py，T 为 task_service.py。发起方可从 ../api/v1/routes/studio/directing.py（工作台）和 chapters.py（草稿、正式方案）反查。工作台路由仍注册，不能按退役设计任务处理。九键中除生成外八项见 one_shot_agents.py:193–259，版本 1，普通调用走 W:983–1005 的 operation.invoke，特殊分派如下。各行末项为 S02g.5 对应业务接回后，退出旧判断前需复验的条件。

| 操作 | 发起、目标和执行 | 交付、读取及退出条件 |
| --- | --- | --- |
| directing_divide | 工作台 D/division.submit_analysis → directing_chapter 章 ID。草稿 C/draft_analysis.submit_analysis → storyboard_division 草稿 ID 与修订。_divide_chapter 在草稿有理解时先补分析 | 工作台分析详情、preview_division、save_division 与历史版本按原文版本和范围核对。草稿 W:1055 → C/storyboard_generation.finish_analysis 复核原文、理解、说明及修订，成功才交付补全理解。save_division 另核确认任务，旧修订不得覆盖 |
| directing_shooting_check | D/shooting_preparation.submit_check_task → directing_chapter。C/storyboard_context.analyze_notes → storyboard_notes 草稿 ID，固定原文和采用或委托的解释。_check_chapter_shooting | 报告留任务，分别 read_check/latest_check、latest_analysis 读取。准备保存与草稿说明编辑由业务另办，旧版报告不能替换当前解释 |
| directing_note_extract | 草稿 C/storyboard_note_extraction:89–128 选来源说明 → storyboard_note_extraction 草稿 ID，_extract_shooting_notes | extraction_preview 按任务和草稿读成功结果，extracted_notes 对照来源和场次。由用户编辑、选择说明后供后续分析，提取不能自动确认 |
| directing_chapter_clues | C/storyboard_objects:173–190 单场或批量按输入摘要锁定复用或补缺 → storyboard_clues 草稿 ID，无输入跳过，批量指定制作建议时绕过 | W:1009 并入保留线索，current_clue_task 与 C/storyboard_generation._planning_clues 读取。复验复用不重扣及失败释放 |
| directing_object_extract | 工作台 D/scene_objects:350 → directing_sequence 场次 ID。草稿 C/storyboard_objects:192、406 → storyboard_objects 候选键或草稿、场、版本、区间摘要。单场、重提、批量按场派发 | W:1015–1034 工作台 complete_extraction 冲突转输出错误，read_candidate 后采用或丢弃。草稿匹配旧成员、补人工来源，load_object_statuses、adopt_objects 另读写。验证人工编辑不丢，分镜 backfill_key 也能供候选读取，不新增提取任务 |
| directing_object_organize | C/storyboard_objects:330–405 手动选成员或自动排队 → storyboard_organization 草稿 ID。W:924–976 → C/storyboard_batches.organize 分批调用 | C/storyboard_organization.members、deliver、latest_report 在交付时复查成员和人工保护，草稿保留归组及建议。失败子批保留 sources 和回执，retry_organization 与 T:484–521 按失败部分续办，追加额度与接受未决重复计费互斥 |
| shooting_direction | 正式方案 C/plan_direction:578–735 → shooting_direction 方案 ID，direct 处理单专业、协作、补查、分镜、核对、位置编写和修正 | review_direction、checked_draft 核对归属、输入和候选，C/shooting_plans 保存前 check_choice。验证过期不能采用，正式前场齐备才唤醒。方案分镜也走本键 |
| directing_storyboard | 工作台经 generation_canvas/runs → D/scene_storyboard:130、189、196、541、763 新建、重提、重试或制作规划 → directing_sequence。C/storyboard_generation.submit_scene 单场、批次、修订 → storyboard_draft 草稿 ID。W:1070–1208 独立执行 | 结构、制作冲突、提示词、内部审查、修正与复查共享任务和检查点。工作台读历史、候选、差异和保存回执，草稿 progress、confirm_review、revise 及 C/storyboard_delivery.deliver 另核交付，复验下述两种推进和保存冲突 |
| directing_storyboard_check | 工作台 D/scene_storyboard:72–129 选已保存画布修订 → directing_sequence，W:977、1672–1743 独立审查或从保留草案定向修正、复核 | saved_check 按画布读最新报告，plan_extraction 按 saved_repair_fields 限制建议，patch_saved_design 仅处理所选修改，采用仍核对画布。验证生成内部 review_storyboard 不另派本任务，重试不重置已用修正机会 |

### 推进与停止的实际边界

- 对象批次先核整批请求及旧任务，再按请求与场次派生 UUID。多场预建整理，单场需其他场有对象、待核候选或在途提取。bind_operation 共用根累计。T:1875–1915 对未删除目标按终态同步。线索成功、失败或取消都释放关联等待，后两者可用冻结本场原文。每场终态记录场次到任务 ID，集合齐全才释放整理，失败场旧候选不充当本轮成功。全失败也可达到释放条件，不能据此推断整理一定有成果。
- 草稿 generate、start_waiting、finish_draft_task（C/storyboard_generation:814–1186）区分已受理任务和后场授权。仅当前配置草稿的当前场任务成功交付才处理漏项回填并尝试推进。承接要前场通过、基础与模型有效、同发起人，其他人不能代办。失败不触发，独立场不连坐。stop 带任务 ID 单独取消，无 ID 仅撤本人等待并递增修订。确认、拒绝、修复回填见 revise。advance_delivery 另核所选任务和审查，冲突或失败留交付状态。
- 方案 C/plan_wait 与 T:221、1881–1896 只允许直接前场等待。保存或同步 refresh_waits，依据或期限失效以 plan_wait_invalid 结束，齐备才补镜头并唤醒原任务。前场分镜失败或取消以 previous_scene_stopped 结束仍在等该场的任务，不向未取得前场的等待项串接。front/src/pages/aiStudio/chapter/components/BatchWriting.tsx:52–108 智能位置并行独立提交、轮询结果，重试共享 storyboard_operation_id，规则位置本地处理。退出组件停止轮询，不代表取消。C/plan_deletion.require_idle 对编辑中或在途任务拒绝删除。
- 交互待答 T:913、1072–1152 释放执行者和期限，原任务保留问题。D/storyboard_dialogue 处理反馈回执、失败建议拒绝或扩大范围确认，答复核对待答和依据后记事件再入队，拒绝建议不等价于取消。续修由 W:1210–1605、1850–1942 执行。批次暂停开关 control_batch_task 的调用方是 C/analysis_batches，未发现九键共享整批暂停 API。原文延期、拒绝追加及批准走 T:982–1058 的来源决定，不能推定每种分镜问题支持同样动作。
- D/scene_storyboard:943–1037 交互首存仅审查通过且非精确方案复核、定向修复或要求手动采用的重试。按初始修订无覆盖自动申请，冲突保留草案、记录应用错误；手动采用核来源、制作冲突、修订、保存回执，恢复另走 restore_storyboard。finish 可返回已有成功行，重复回调防护仍需后续实证。
- task_claim.recheck_wait 复核待答，明确失权 task_access_denied，临时不能核实不视为永久失权。T:1719–1858 超期 queue_expired 或 execution_timeout，重启可恢复检查点或已知未发按原任务接续，未决 chapter_request_unknown，无法恢复的本地执行 execution_interrupted。正常 finish 仍按上述目标同步。target_removed 直接跳过同步，C/storyboard_abandonment:24–47 显式取消仅覆盖草稿分镜、说明检查、划分和提取，未列线索、说明提取与整理。删除或升级中断后不残留等待尚缺同版证据。

### 复核证据与待验

用 `git grep -nE 'submit_one_shot_task|submit_scene|start_waiting|refresh_waits|WAITING_|_sync_target|finish_interactive_storyboard|storyboard_operation_id' be7f84d9e -- backend/app front/src/pages/aiStudio/chapter` 复查。旧消费者还包括 W:285、884–918 领取和阶段，T:250–373 受理，llm/task_dispatch:188–281 和 C/source_execution 的额度与依据，task_claim 的来源校验，task_queries 列表与结果、D/storyboard_dialogue 事件游标及 D/scene_storyboard:734 文件引用。不能单改键名或把合法历史读取视为越界写入。

现有用例位置为 backend/tests/agent_validation/test_shooting_batch.py、test_shooting_dependencies.py、test_shooting_recovery.py、test_draft_division.py、test_shooting_notes.py 及 backend/tests/directing 下 test_interactive_storyboard.py、test_existing_storyboard_check.py、test_division_versions.py。本票仅静态核对，未运行测试、模型或服务。S02g.5 需以已保存章节复验各行，确认真实调用、重放、回执、计量、文件保护和异常收尾等价后按键退出核心分支。S11、S12b、S10b 联合版本新增入口、可恢复引用与迟到结果待验，未签收。

复核结果：上述检索 104 处，表内 9 键，基线至本票起点的 Worker、TaskService、chapters 与 directing 服务差异为空，git diff --check 通过。
