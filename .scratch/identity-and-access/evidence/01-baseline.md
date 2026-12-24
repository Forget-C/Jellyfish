# S02d 实施前复核

集成起点及固定审查基线 `41aedcb49e58883dbec083a71b9c2132558f43da`。01 工作树与集成分支初始 SHA 相同。按 [R18](../../chapter-agent-workflow/identity-and-access-index.md#整体核对后的决定) 静态追踪，未连接数据库、存储或模型。以下标明要守住的主体和生效点，尚未验证生产默认绑定、隔离受控主体或真实多账号。

## 归属与并行边界

[逐表清单](01-tables.md)由 `backend/app/models` 的类声明、混入、列和复合外键逐项核对。与专题设计分组相同。特别注意助手生成按画布和源请求组合继承轮次，Take 经场次还要核对任务输出序号，划分头经章节还要核对同章版本。预览和审批主体不能依赖仍存活的业务对象。文件用途以文件为主，同时检查使用方。任务的导航项目不足以确定归属。

核对 `/private/tmp/jellyfish-s06d-facts-handoff.md` 和 `codex-s06d-facts`，盘点时分支仍在同一基线，已有 03、04、05、39、40、41、43 七票。未联验其余 57 票。67～69、79 需再核对双方实际 SHA、迁移头、表和公开入口。S02d 在 `services/task_service.py`、`services/directing/task_budget.py` 绑定发起人、授权、占用和回执，在 `services/chapters/{tasks,analysis,source_agent}.py` 控制受理、取材、工具和采用，在 `api/v1/routes/studio/chapters.py`、`ChapterRawTextEditorDrawer.tsx` 保护项目、编辑和恢复。S06d 提供新增对象、引用及采用点，需由实际调用方联验，不据公共协议推断专项通过。

## 入口、旁路和观察点

后端相对 `backend/app`，Studio 路由相对 `api/v1/routes/studio`。下表的用户指可信当前成员，执行均回到原发起人，维护仅限原职责。列表在截取和计数前核实，直接地址、正文和实际父级交叉核实。拒绝后由有权者重读并检查事件、外发和回执。

| 入口 | 主体、动作与实际目标 | 生效点和复读依据 |
|---|---|---|
| home、projects、chapters 及历史深链 | 用户读项目、章、历史，操作人建章、保存、恢复。私人新稿和已有章编辑稿还限原用户 | 项目列表、最近项和统计，章节版本写入、历史与保存回执，按原章和请求号重读。纯文本任务限提交内容 |
| story_identities、story_relations、story_changes、story_evidence、story_splits | 用户按真实项目查身份、证据、关系和中间节点，操作人预演、合并、拆分、批量决定 | story_access → project_graph，检查旧游标、图路径、版本、逐项决定和变更回执。章内确认不等于更新项目 |
| entities、project_assets、generation_tasks | 用户读库或项目资产，操作人选图、导入、复制或按槽生成 | asset_image_tasks → GenerationSubmitter → 任务输入、图片行和用途。核实来源与独立副本，复查请求命中、目标版本、同号重建 |
| directing、chapters 中分镜和交付 | 操作人修改章下草稿、场次、修订、试拍和批次 | waiting_authorizations 先于任务，核对占用、逐项预演、任务输出、固定 Take、草稿版本、首次交付和放弃记录 |
| generation_canvases、助手和事件直连 | 项目成员或自由画布创建人及租户管理员，读写、复制、运行、接管 | generation_canvas/store.py 与运行节点、占用、当前输出、检查报告、运行及保存回执。订阅重连、批量工具和各素材独立核实 |
| chat_sessions、experiment_sessions、lab_chat、text_trials | 个人会话创建人及租户管理员，发消息、试验、恢复 | 消息、附件、压缩摘要、工具、活动轮次和 session_transport 事件续读。断线后核对实际模型实收与重开内容 |
| api/v1/routes/llm.py、prompts、generation_prompts | 成员读允许的能力及预览，管理员改凭据、测试、导入、验证和切换默认 | provider、model、model_settings、模板与实际引用。复查 studio/template_defaults.py 及 chapters/tasks.py 的设置锁，创作响应不得带凭据 |
| files、封面、缩略图、媒体地址及诊断 | 用户按至少一个有效依据读取，操作人上传、复制、登记或删除 | file_download_response 含 Range，核对详情、物理键暴露、预览、签名、用途和引用保护。file_cleanup.py 维护扫描另验目录边界 |
| canvas_mcp/server.py、uploads.py、files.py、tools.py | 部署密钥后映射默认成员，限自由画布工具，上传、领取、预览与导出逐次核实 | 上传保留、preview_media、canvas_export_files、工具命令、画布版本和运行回执。项目私有文件排除，过期领取不得再用 |
| task_queries、task_sources、task_events 与 task_service | 用户按真实目标查任务、事件、取消、重试，私人输入限发起人 | 受理前固定原用户、请求和实际目标。重试核原链，比较任务列表、来源标题、公开文本、输入输出与重复受理数 |
| TaskWorker.tick、claim/claim_next、_load、_execute | 领取前限调度，领取后按原发起人重查目标、依赖、预算及执行者 | 条件领取、取材、每次实际发送、检查点、待答和重启。查 worker 标识、提供方收到的内容和次数、原额度、占用及事件 |
| chapters/source_agent、assistant_skills、generation_canvas/assistant_* | 原发起人按授权选段、项目、文件、工具和子任务范围调用 | 取材、工具执行、反馈再发、压缩重试和候选采用前复核。对照反馈、原文、被拒稿、决定、工具结果及正式重读 |
| approval、automatic_approval、generation_canvas/approved_edits、approved_generation | 申请人、决定人和执行者分别核实主体、版本、组与原许可 | submit/read/decide 和实际执行分开查。核对审批快照、决定、分组执行回执及已受理任务，含无任务的等待和旧勾选 |
| TaskWorker._lookup_submission、_poll、_save 与 TaskService.finish | 回调按原请求和工作者核对，只补必要远端事实，交付另验资格 | 检查 record_poll_result、add_output、deliver、草稿更新、_sync_target、预算、文件和回执。对比取消前后、旧执行者与接管方 |
| ChapterRawTextEditorDrawer、useGenerationCanvasEditor、useGenerationCanvasRuntime | 当前用户核对稿件、窗口编辑权和正式版本，接管不转让原命令 | 写本机稿、查回执、人工恢复和正式提交分别观察。旧页迟到、旧订阅、跨设备冲突均比对新输入、请求号、服务端版本和执行次数 |

## 切换前对照

- 静态读取 `backend/alembic/versions` 的 revision 与 down_revision，共 42 个版本，根 `68e14fd0c209`，唯一头 `ea8a7c8ad015`。仅承接来源明确、正式链可升级的单用户部署。按[现有迁移限制](../../../docs/development/architecture/database-migrations.md)核实版本、结构、父链、唯一性和备份。非空无版本、退出链、冲突或归属矛盾停止。经过 `174afba8895d` 要求 providers 为空。保留旧库可能存在的 directing_chapter_transitions，不计入 82 张表。
- V1 仅空库和合成旧库，停旧 API、Worker 和旧页面写入后走 app.scripts.migrate_database 及业务种子。对照 ID、时间、原署名、JSON、审批摘要、历史、请求、文件地址、模型设置和四类系统模板。失败按配套备份及版本回退。仅明确旧来源一次补 default/admin，缺少真实项目的任务不得公开。不得用长期空值回退。
- 活动记录逐项区分排队、前置等待、待答、追加、会话活动轮次、运行占用、本地中断、远端已有 ID、未明受理、取消在途、批准未执行、旧协议已过期、已终态。保留实际消耗和未知占用。原请求先查回执，有效权限与原快照同时满足才续接，不能确认则保留并停下。旧 approval_upgrade 已失效决定不得复活。
- `core/storage.py` 和 `services/studio/files.py` 对照内部 files/（含 files/mcp-canvas-uploads/）、generated/、previews/（含 directing/）和外部原 base path 下 provider-references/v1/sha256/。保持键、桶和原用途，复用前核实内容。扫描只核对旧 files/、generated/ 许可，无法证明未扩大就暂停，不接管根目录或清理未登记对象。
- 浏览器 localStorage 的 `jellyfish:chapter:<编码项目>:edit:<章>` 或 `new:<稿>` 保存 title、raw、condensed、notes、创意、决定、review、receipts、pending 等，sessionStorage 的 `jellyfish:simplification:<项目>:<章>` 留 source 和 requestId。画布 `jellyfish:generation:<项目>:<画布>:recovery` 为 schema 1 的 baseline、document、pending，`jellyfish:generation-run:<项目>:<画布>` 留 cardId、command 和预览凭据。另核对 :view: 布局、连线端点、draft-assistant、assistant-highlight、assistant-card-review、assistant-conflict-review、assistant-conflict-submission 和 prompt-edit 确认。旧窗口锁不授予新编辑权。仅默认管理员按实际目标按需核实，保留新旧差异，成功承接后才清对应旧项，损坏、空间不足或归属不明不覆盖。

## 可复验条件与历史缺口

下列均为本版静态观察，未动态复现越权。每组用同一输入做允许对照，记录 SHA、主体、变更时机、请求、提供方实收、两端结果与剩余缺证。

1. story_identities.py 的 story_access 固定 write=True。进入图后撤操作再撤读取，分别试列表、受限中间节点、旧游标、预演、提交与恢复。对照 [S04a 29](../../project-story-materials/issues/29-restricted-and-stale-paths.md) 和 [34](../../project-story-materials/issues/34-navigation-and-edit-protection.md) 的隔离 StoryAccess 与 390px 导航补验，历史已测拒绝不能外推真实账号。
2. generation/submission/submitter.py 可在 source 缺失时写空导航项目，task_sources.py 非角色资产导航可为空。建项目专属资产生成任务，改变权限后查中心、事件、重试和实收，再删除同号重建，核对旧审批和回执不转移。
3. 章节 pending 走 chapterSaveReceipt，画布恢复可调用 send。两端分别制造已成功丢响应、明确未受理和未知，恢复时查是否首次写入。另对比审批仅勾选与已批准未执行。
4. task_service.py 的 finish 在 deliver 之外可按 draft_id 和 analysis_revision 写 adopted_understanding。分镜划分结束前取消、撤权或更换工作者，再回交 completed，比较草稿、后续任务、文件、首次交付及正式成果。
5. 整章检查仅许修复选段，换人重查原凭据、越界稿和历史。异端精简迟到、建章时续写、提交后接管分别核实原稿和新输入。两项目及自由画布共用素材逐一撤依据，比较用途隐藏、下载、删除保护、独立副本和外发。
6. [S06b 46](../../chapter-creation-source-foundation/issues/46-acceptance.md) 累计 183/201 项、85/95 故事。补 07.1、07.2 同浏览器切换，30.3、30.5 私稿和被拒输入，31.2 无权定位，39.4 撤权建章，40.1 正式历史。40.4 旧深链、46.5 全域零事件另判。保留原缺 18 项、10 故事及 S06f 早期 17 条关联口径。
7. [S06c 验收](../../chapter-classification-identity-reference/evidence/acceptance.md) 累计 228/242 项、101/104 故事。补 21.3 补查中失读，31.4 无权目标，32.3、33.2 单项及批量决定，43.1、43.4 任务归属与迟到，48.2 恢复前失权。44.4 下游保护和 54.3 整体恢复另判。54.3 原直接反例已修复，整体仍缺证。保留原缺 14 项、3 故事及跨章、剧本和真实语义限制。
