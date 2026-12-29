# 05: 媒体、卡片与验收

**What to build:** 制作人员能核对媒体从生成或处理请求到原件、卡片、报告和当前选用的完整关系，为换片后保留历史提供依据。（S02g.1 用户故事 3、4、6、13、45、51、61、62）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读清点四个操作，重点核对易遗漏入口 1、2、5、7。

**规格对照**　A-02、A-03

- [ ] 按图片生成的实际目标核对项目、资产库、人物候选、档案照、定妆、实验室、画布及助手路径，分别标明输入、交付与后续选用者。
- [ ] 沿画布远端视频梳理原始参考及参数、提交意图、受理事实、查回、取消、迟到、下载、文件序号和失效目标。记录实收证据与缺证范围。
- [ ] 追溯画布验收所用原件、报告、建议及后续采用，区分历史另存与改变当前选片。列出任务结果、文件使用和业务引用的读取方。
- [ ] 核对本地截帧或音频处理的独立入口与自动触发，标明源文件、产物、失败恢复和是否需要模型的现有依据。交接 S02g.3 各操作主责及退出条件。

## Comments

### S02g.1 只读盘点完成（01 固定版本 be7f84d9e）

以下文件相对 backend/app/services，画布文件相对 generation_canvas。入口 1、2、5、7 交叉核对。此外，实验室和拍摄业务也能提交视频，不能只统计画布。

#### 入口与接收者

generation/submission/{capabilities,submitter}.py 将图片和视频走异步任务受理，视频及 Vidu、Kling 图片走远端，其余图片可由 Worker 直接调用。直接执行仍有任务。预检、能力查询、审批与订阅本身不计生成。generation/gate.py 核实目标，generation/task_snapshot.py 拆出目标、预期版本及有序 TaskInput。../task_worker.py 执行，generation/media_execution.py 的 deliver_media 和 prepare_portrait_delivery 按以下目标交付。

| 发起与原输入 | 原件归属与后续选用 |
| --- | --- |
| 项目或库资产 studio/generation/asset_image/build_submission.py，资产、槽、版本、提示、参考、数量与候选标志 | asset_image_slot 映射具体资产表的 *_image_slot。generation/publishers/asset_image.py 核演员、场景、道具、服装等父项、空槽及版本，成功维护主图及默认视图。候选等用户采用，冲突保留任务原图。旧 character 无角度槽跳过发布，不能据历史分支认定仍开放 |
| studio/appearance_candidates.py，项目 appearance_candidate（来源角色仅回查）、库 library_appearance_candidate，形象视角、描述及编辑参考 | TaskOutput 归档，标记跳过发布，明确采用才入演员档案。studio/appearance_receipts.py 区分查回、恢复和重试 |
| 同入口指定演员 actor_portrait，固定原演员、视角、编辑来源和 portrait_basis | studio/portrait_delivery.py 复核原档案及编辑成员，按任务与序号交档案照，可从保存原图恢复。与旧 actor_image_slot 分开 |
| studio/look_generation.py 的角色定妆，角色、角度、槽及生成依据 | character_look_image_slot 经 publish_look_image 复核原定妆，角色造型页读各角度与历史，失效不覆盖新版本 |
| directing/production.py 的 directing_image 或 directing_unit，确认设计或提示词修订与参考 | 图片登记 directing_reference 供拍摄选参考，视频按修订、任务及序号 register_take，候选与正式选用分离 |
| studio/media_trials.py 或 chat/media_tools.py，实验室会话 experiment_session、提示与附件 | 图视频归任务输出，task_service.py 同步会话，studio/media_receipts.py 查回。助手工具 submit_only 返回回执，等待模式返回结果，轮次和流式消息不重复创建媒体任务 |
| runtime.py 单卡、selection.py 集中逐卡、获准 MCP（../canvas_mcp/generation_runs.py）及助手委托 canvas_node | 原请求号关联运行、卡和节点。assistant_generation.py 按用户授权版本冻结依据，approved_generation.py 推进审批，assistant_generation_approvals.py 查各版，恢复读原回执。结果集、当前输出和制作位置选片分别读取 |

#### 视频与原件

1. generation_inputs.py、execution_basis.py 与 model_adapter.py 负责预检、卡片依据和适配。保留模型配置、提示和参数，按角色与序号恢复首尾帧、关键帧、底片、参考图视频、主体素材。generation/media_execution.py 构造提供方请求。预检不能单独证明对方收到哪些字节。
2. task_service.py 的 claim 标记 canvas_unsent_owner，只有仍能证明未外发才可重排。begin_provider_submission 核本轮、取消并先落在途事实。record_submission 固定非空远端号，未知受理保留原任务，无查询能力不能重发。有能力时 ../task_worker.py 的 _lookup_submission 用原任务号查回。claim_poll 按前任与发起人接管，轮询沿原号。无号停止仅停止跟踪，有号分记取消请求、提供方响应与后续状态。
3. Worker 的 _save 校验数量，按序下载、存储并登记，resume_canvas_output 续收原成果。add_output 拒绝非运行、取消、已移除目标及同序异文件，项目写 generated，画布按画布、节点、序号写 canvas_history。已登记部分保留，终态迟到不再发布。settlement.py 按序同步节点，成功形成 CanvasResultSet，锁画布复核可运行、依据一致且单视频可用才更新 CanvasCurrentOutput。改卡导致依据失效可留历史。移除目标、撤权、旧领取者交错仍需专项复验，不能从正常路径推断全部安全。
4. task_queries.py 供授权列表、详情与来源回跳，task_events.py 供逐项输出事件，画布 events.py 和 current_state.py 供运行与当前投影。files.py、file_usage.py、saved_media.py 分查画布文件、处理来源及选片引用。释放前还须核对历史、任务与业务引用。

#### 验收与采用

checks.py 预检和规则项可直接返回，模型项以 canvas_check_report 为目标提交 canvas_check。post_checks.py 核原节点、结果位置、文件和历史依据，material_checks.py 与 joint_checks.py 处理素材和联合检查，batch_checks.py 汇集批次。../task_worker.py 的 _canvas_check 执行。persist_check_report 存报告与项到任务的映射，read_reports 按项目、类型、目标和任务号投影状态与成功结果，缺项显示失败。归档报告仍可读。check_repairs.py 定位问题，建议由用户决定是否改稿或复核，不自动重拍。历史原件主动另存后再连验收卡；shot_selections.py 校验制作位置的选片，saved_media.py 更新使用，另存与换料均不能据此推定改选。

#### 本地处理

独立保存已连接视频的处理卡（store.py）和视频发布为当前输出（settlement.py）都调用 media_processing.enqueue_processing。未发现通用手动首次提交接口。来源是上传完成的内容视频，或发布结果集指定位置。画布、卡、操作、源卡、文件及适用的结果版本和位置共同去重。canvas_media_processing 以 canvas_processor 为目标登记 source_video。手选帧走 picked_frames.py，排除于自动队列。

Worker 在模型分派前走 execute_processing，核执行权、租户和源存储键，本地提取首尾 PNG 或 ffprobe 清点后 ffmpeg 抽第一轨 MP3。空轨失败。任务号作文件号，finish 回调登记文件及使用，结果含文件号及适用的轨数。processing_outputs 仅读当前来源最新尝试的位置 0。runs.py 委托 retry_processing 锁定同源失败尝试并关联后继，旧请求返回当前状态，换源拒绝。静态路径无需模型，实际资源归还、取消中断和零模型调用留 10 及后续实测。

#### 复核与交接

- 已对照上述定义、调用及 backend/tests/test_generation_canvas_{processing,audio_processing}.py、test_canvas_submission_recovery.py。可用 git grep -nE 'GenerationTargetKind|enqueue_processing|persist_check_report|begin_provider_submission|add_output' be7f84d9e -- backend/app 复查。仅盘点，未运行服务、测试或重新采集媒体。
- 历史证据见 .scratch/independent-canvas-production/issues。37 的三图顺序为 0、1、2。47 未知时等待、重启、重放、停止均未新增生成，新授权再增一次。49 按生成、查询、取消、下载记录轮询断线 1/2/0/1、下载断线 1/2/0/2、上传回执丢失及发布回滚均 1/1/0/1。64 受控 Vidu 收到所选绿色帧。80 五批图换料后两报告保留原文件，选片及第五批当前输出不变。81 无声限制及 82 自愿改稿不证明真实声画语义。保留 46～50 首败、未覆盖的授权竞争、恢复上限与多位置混合恢复，以及 80～84 原验收状态。受控记录不证明真实供应商、费用或本版全链路。
- S02g.3 图片由资产、拍摄、实验室与画布各目标适配器负责，逐目标复验权限、候选及冲突。视频由媒体执行与各目标接收方复验实收、失联、取消、迟到、续收和原件序号。验收由画布检查方复验报告、另存与选片独立。本地由画布处理方复验两入口、换源、重试及零模型。各自须经新入口与旧证据同版对照、合法读者和引用保护不退化、旧分派无剩余调用后才退出。10 先承接视频和本地对照。S11 授权、S12b 后继文件保护、S10b 时间继承与未知提交均待联合复验。
