# 01: 固定版本与操作清单

**What to build:** 维护者能从一个明确的应用版本查到有哪些业务操作、谁仍能发起，以及哪些名称只用于解释历史。（S02g.1 用户故事 1、2、7）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　本阶段没有新增跨阶段前置。只读核对现行声明、调用方和已有证据，清单仅用于迁移对照。

**规格对照**　A-01

- [x] 以规划核对点 2c26ec4b2 为起点，标明实施时的实际集成版本。逐项说明新增、改名、退役、目标或入口变化，保留原始分母。
- [x] 按主责列出资产、媒体与交互 9 项，章节、原文与剧本 5 项，拍摄、工作台与分镜 9 项。对照 17 项一次性 Agent 能力，复用同一标识时只计一次。
- [x] 将 3 个退役标识与旧自动验收名称分别列出。分开判断名称存在、历史可读、可新发起与可恢复，记录不确定项及其核对依据。
- [x] 为各项保留稳定标识、版本含义、当前来源、后续责任和证据状态。能从一个同键多目标的实例看出操作数与可达组合数的区别。

## Comments

### A-01 · 只读核对完成

规划点 `2c26ec4b2` → 固定实施版 `be7f84d9e94cec57c2c977b3022305308e0ddf5a`。用 `git diff --name-only 2c26ec4b2 be7f84d9e` 复核，差异仅在 .scratch、GLOSSARY.md 和 docs。下表逐项均无新增、改名、退役、目标或入口变化。未合入分支另由 11、27、28 票核对。

所有判断仅据该版源码。路径相对 backend/app/services，行号对应固定版。task_service.py:59–69 的 TASK_KINDS 有 9 个显式键，加 one_shot_agents.py:193–305 的 17 个键，共 26。下表“1”为 OneShot 的 agent_output_version，Worker 在 ../task_worker.py:834–839 按键与该值查找。“—”为集合显式成员。两者均未确定未来 operation_version，不据此续办历史任务。

| 主责 | 在用键 | OneShot | 发起方或受理来源 |
| --- | --- | --- | --- |
| S02g.3 | `script_character_portrait` | 1 | studio/entities.py 人物分析 actor |
| S02g.3 | `script_scene_info` | 1 | 同上 scene |
| S02g.3 | `script_prop_info` | 1 | 同上 prop |
| S02g.3 | `script_costume_info` | 1 | 同上 costume |
| S02g.3 | `text_chat` | — | generation/submission/submitter.py 画布文本任务 |
| S02g.3 | `image_generation` | — | 同上，图片生成请求 |
| S02g.3 | `video_generation` | — | 同上，视频生成请求 |
| S02g.3 | `canvas_check` | — | generation_canvas/{checks,material_checks,joint_checks,post_checks}.py 验收 |
| S02g.3 | `canvas_media_processing` | — | generation_canvas/media_processing.py 本地媒体处理 |
| S02g.4 | `chapter_idea` | 1 | chapters/tasks.py 创意候选 |
| S02g.4 | `script_simplify` | 1 | chapters/tasks.py 原文精简及 chat/analysis_tools.py 工具 |
| S02g.4 | `script_consistency` | 1 | chapters/tasks.py 一致性检查 |
| S02g.4 | `script_optimize` | 1 | chapters/tasks.py 修正 |
| S02g.4 | `chapter_analysis` | 1 | chapters/{draft_analysis,analysis_batches}.py 章节分析 |
| S02g.5 | `directing_divide` | 1 | directing/division.py 划分 |
| S02g.5 | `directing_shooting_check` | 1 | chapters/storyboard_context.py 与 directing/shooting_preparation.py 拍摄检查 |
| S02g.5 | `directing_note_extract` | 1 | chapters/storyboard_note_extraction.py 提取备注 |
| S02g.5 | `directing_chapter_clues` | 1 | chapters/storyboard_objects.py 章节线索 |
| S02g.5 | `directing_object_extract` | 1 | chapters/storyboard_objects.py 与 directing/scene_objects.py 对象提取 |
| S02g.5 | `directing_object_organize` | 1 | chapters/storyboard_objects.py 对象整理 |
| S02g.5 | `shooting_direction` | 1 | chapters/plan_direction.py 拍摄方向 |
| S02g.5 | `directing_storyboard` | — | directing/scene_storyboard.py 分镜生成 |
| S02g.5 | `directing_storyboard_check` | 1 | 同上，已保存分镜审查 |

9 + 5 + 9 = 23，其中 4 + 5 + 8 = 17 项 OneShot。对象提取在 chapters/storyboard_objects.py:228–229 提交到 storyboard_objects，在 directing/scene_objects.py:382–383 提交到 directing_sequence，至少两个可达组合共用一个键。工具直接 invoke 无新增任务。授权、目标变体和恢复条件见后续 04～09 票，表内存在提交来源不保证任意用户或任意旧记录可用。

### S02g.6 退役复查

以下三个键仍在 TASK_KINDS，无 OneShot 版本。旧公开提交及读取路由已退役，契约依据为 backend/tests/directing/test_retired_routes.py 中的 404 断言，本次未运行。通用任务查询仍有 task_queries.py 的 list、results，专项结果解释见 directing/task_query.py:15–35。实际可见性依赖原权限和记录。

| 键 | 历史解释 | 新发起风险（无旧公开入口） | 恢复风险 |
| --- | --- | --- | --- |
| `directing_design` | SceneDesign | directing/ai.py:389 的 submit_ai 仍识别该键，未见专用提交调用方 | Worker 仍识别设计 |
| `directing_review` | ReviewPacket | directing/production.py:289–321 仍有 submit_review → submit_ai | Worker 仍识别审稿 |
| `directing_review_revision` | ReviewRevisionCandidate | directing/review_revision.py:298、349 仍有生成及人工预览提交 | Worker 另有 :1047 专项处理 |

task_service.py:250 的集合检查未排除三者，../task_worker.py:276、884 仍有领取候选与分派判断。没有证明存量任务一定可恢复，也不能签收为完全禁止内部重启。08 票继续追溯间接调用，S02g.6 需证明没有新写入及恢复旁路后再退出旧分派。

分母外的 `canvas_auto_check` 在 task_service.py:60 仍有旧常量，generation_canvas/retirement_upgrade.py:18、120 识别历史写入者，task_queries.py:176 从列表排除。未验证按 ID 读取的实际可见性。该键不在 TASK_KINDS，不能经常规 submit 新建，也不在上述 Worker 普通领取集合。未发现活动触发或专用恢复入口，勿据升级识别推断可重跑。复查命令为 `git grep -nE 'directing_(design|review)|canvas_auto_check|AUTO_CHECK_DISPATCH' be7f84d9e -- backend/app`。
