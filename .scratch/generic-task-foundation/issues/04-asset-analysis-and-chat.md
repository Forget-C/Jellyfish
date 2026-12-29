# 04: 资产分析与文本交互

**What to build:** 资产及实验室维护者能追到四类资产分析与文本对话的真实入口、接收方和回执，分清直接交互与后台任务。（S02g.1 用户故事 3、4、14、51）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读清点五个操作，重点核对易遗漏入口 1、2、7。

**规格对照**　A-02、A-03

- [x] 分别追踪人物、场景、道具、服装分析的实际输入、业务目标、执行能力、候选或回填、失败处理及结果读取方。同义复用不加新键。
- [x] 对文本对话逐项区分实验室即时或流式输出、画布文本卡、助手及多版候选，记录哪些只有轮次，哪些真正取得任务受理回执。
- [x] 沿实际工具、MCP、审批后发起及断线查回路径核对原请求、目标、授权和关联凭据。记录停止对话与取消已受理任务的不同后果。
- [x] 标明同一能力的共用实现、专有返回差异、历史证据、缺口和 S02g.3 退出旧判断所需的对照。明确无实际入口的组合。

## Comments

### 固定基线 be7f84d9e · A-02、A-03 只读核对

沿用 01 的五个键、四项 OneShot v1。下文服务路径相对 backend/app/services，前端组件相对 front/src/pages/aiStudio/assets/components。S02g.3 接续迁移。证据均为源码与测试用例，未运行真实业务或读取存量数据。

#### 资产检测

ResourceAnalysis.tsx:64–75 用编辑中的字段和补充信息生成 description，以名称为 context，按输入复用 request_id。POST /api/v1/studio/entities/{entity_type}/{entity_id}/analysis/tasks 仅接受下表四类。studio/entities.py:37–51 锁定真实资产，缺失报 404，按资产所属项目或资产库核 execute。submit_one_shot_task 固定项目、资产元数据、analysis_basis、模型和输入，拒绝活动冲突，返回 TaskCreatedRead。下表对应 one_shot_agents.py:277–299 和 backend/tests/test_asset_analysis_tasks.py:63–74 的字段样例。

| 键 | target_type / target_id | 执行器与候选示例 |
| --- | --- | --- |
| script_character_portrait | character_portrait_analysis / actor_image:{id} | CharacterPortraitAnalysisAgent，hair 短发 |
| script_scene_info | scene_info_analysis / scene_image:{id} | SceneInfoAnalysisAgent，spatial_layout 狭长走廊 |
| script_prop_info | prop_info_analysis / prop_image:{id} | PropInfoAnalysisAgent，materials 黄铜 |
| script_costume_info | costume_info_analysis / costume_image:{id} | CostumeInfoAnalysisAgent，colors 深蓝 |

四类均经 ../task_worker.py:_text 解析冻结模型、调用对应 analyze_*_description、校验结构化输出并以 finish 保存结果。无专项档案写入。one_shot_agents.py:262–275 只在调度许可 technical_retry 时额外调用一次。非法字段、重复建议、虚假原文依据的失败断言见 test_asset_analysis_tasks.py:97–112，失败无结果。ResourceAnalysis 按目标跟踪，可请求取消，终态读取 suggestions、issues，区分原文依据和推断，逐项采用前重读，修改编辑表单。studio/asset_task_access.py:123–137 用更新时间和内容摘要标记 asset_changed，依据缺失或已变时只供查看。旧展示缺失、受理时展示保留及同 ID 重建隔离另见上述测试 :114、155、172。未见 character 独立分析入口，人物指 actor。目标带 image 前缀也不产生图片。

#### 文本与工具受理

- 实验室文字试验。studio/text_trials.py:send 以 session_id、幂等键和本次输入调用 generation/runtime/text_chat_streaming.py。用户消息关联 interaction_run_id，提交后进程内执行，返回 turn_id 和事件游标。内部 task_id 指轮次。断线按消息和事件恢复，结果未知可报 409，cancel_text_interaction 按原会话停止。generation/submission/capabilities.py:84 虽列 inline、streaming、async_polling，未找到独立 inline 或后台 text_chat 的现行实验室提交调用。即时显示和终态消息均不能据此计任务。../task_worker.py:980 仍有按消息顺序调用并追加实验室回复、返回 assistant_message_id 的分支，保留兼容核查，未证实历史数据量或可重跑性。
- 实验室助手。chat/laboratory.py 的对话回复属于轮次。chat/analysis_tools.py 直接 simplify_script 无任务，submit_analysis_task 限 script_simplify。chat/media_tools.py:181–225 的图片、视频工具才会另取媒体任务回执。chat/turn_recovery.py:37–105 由 tool_call_id 关联原工具、任务卡、accepted_tasks 和输入快照摘要，按同租户、发起人、未移除的 experiment_session 和原会话查 ID、kind、input_snapshot，逐项比对。校验失败不能认领旧回执。stop_turn 校验会话代次、结束活动轮次并保留部分回复，已受理任务另行取消。未见工具直接提交四类分析或实验室 text_chat。
- 外貌文字建议补充 01 的来源。../api/v1/routes/studio/generation_tasks.py:185–207 → studio/appearance_assistance.py。项目 create 对应 appearance_text / 项目 ID，库 execute 对应 library_appearance_text / 租户 ID。按幂等键经 appearance_receipt 查回，extract、optimize 只用选中文字，默认模型须支持非流式，否则 422。两者均直接提交 text_chat，返回任务 ID、状态和复用标记。CandidateAssistance.tsx 由有权发起人读取 result.text，采用只更新外貌要求，生图另办。
- 画布用户及 MCP。generation_canvas/runtime.py:145–240 用画布、request_id 和含 preview_token 的命令摘要核回执，预检确认实际卡片和模型能力。planner.py:88–114 将编译文字作为一条用户消息交给 GenerationSubmitter，目标 canvas_node / 节点 ID。回执含画布、卡片、run_id、task_ids。../canvas_mcp/tools.py:51–69 限当前主体的自由画布会话，generation_runs.py 的 canvas_submit_run 标记 mcp，按原请求读 receipt、按任务读 run，未知返回空，快照和游标事件可补读，canvas_cancel_run 按运行或节点请求取消。MCP 此处直接走预检提交，未见经助手审批或提交资产分析。
- 画布助手。generation_canvas/assistant.py 的模型对话没有生成任务凭据。approval_tools.py:125–138 按 submit 权限、预览 ID 和版本发起审批，编辑与生成分开。approved_generation.py:244–354 在决定后复核 execute 和实际输入摘要，变化转冲突，忙则待复查，通过才以决定关联请求交给 CanvasRuntime，来源 assistant。用 read_receipt 按决定查运行与任务。assistant_generation_approvals.py:56–158 逐版登记、查回，停止后保留已受理运行。_text_variant 校验同卡、序号、审批请求及首版，task_service.py:404–415 让同一指令的正文版本共用 operation_root，每版各有冻结输入、任务和交付。审批号、助手回复均不能充当任务 ID。

#### 交付、查询和退出旧判断

../task_worker.py:829、2121 起对画布和外貌共用 _generated_text，按冻结响应模式执行，空白报 text_result_empty。画布可提交公开增量，成功返回 text、model_id。generation_canvas/settlement.py:63–100 在可读时转换为文本端口输出，成功形成 CanvasResultSet，当前依据仍可运行且摘要相符才更新 CanvasCurrentOutput。失败、撤权和过期候选不能据增量冒充当前选用。纯文本无新增 TaskOutput 文件，画布输入引用仍按 runtime.py:204–226 单独核查。

入口 7 由 task_queries.py 的 list 按状态、键、项目和目标筛选，status、event_head、result(s) 按读取范围提供状态、游标和结果。非私有标题可退为键名。task_sources.py:44、116、140、162、175 从资产前缀及当前记录、画布运行节点或会话生成来源，画布缺失有删除提示。未见两种外貌文字专属来源映射，不承诺回跳。历史依据、任务输入和当前业务名称不可互换。

退出旧判断前逐目标比对上述回执、计量、失败与取消、公开增量、旧展示、候选采用和回跳，再移除 Worker 的 kind / target 分派及提交、读取侧特判。三并行分支尚未合入，尤其 S11 工具开放与授权、S12b 文件保护、S10b 迟到结果待同版复验。复查可用 `git grep -nE 'ASSET_ANALYSIS_AGENTS|text_chat|submit_assistance|record_acceptance|canvas_submit_run|_text_variant' be7f84d9e -- backend/app`。本票仅改盘点记录，检查五键及四项验收标记、git diff --check，无运行路径变化，未执行模型或测试套件。
