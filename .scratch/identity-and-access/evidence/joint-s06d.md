# S02d 与 S06d 联合集成核对

从 `41aedcb49` 先合入 S02d `6c0bac9db`（`ebfe9530f`），再合入 S06d `b93b82789`（`c73d0ceb7`）。以两次合并的实际结果核对交界行为。原 [S02d 矩阵](79-matrix.md)、[S02d 单分支双库复验](79-v6-final.md)和 [S06d 判分](../../chapter-story-facts-features/evidence/results.md)独立保留。双库记录来自原实施会话，本轮没有重跑双库。

## 审查与修复

- 项目与章节。保留建章前主体校验、锁内授权、章节事实决定与历史同事务、任务列表权限和同秒排序。删除时同时清理历史回执并退役关联分析。重新生成合并后的 OpenAPI 客户端。
- 草稿分析。在项目锁内先处理重放，再拒绝已建章编号的新请求。删除后禁止从已退役任务续查或采用。迟到请求修前返回 201，修后返回 409。另验原回执可重放和删除后旧依据不可复用。
- 并发编辑。原基线遗漏摘要等字段，旧窗口可覆盖另一窗口修改。补入摘要、序号、状态与章节实例，旧窗口提交从 200 变为 409。
- 本机暂存。检查事实决定的基本形状，建章回执迟到时保留后续决定。旧八项输入快照补空决定参与比较，原请求编号与正文不变。损坏旧稿只能复制，原记录保留。
- 分镜与素材。覆盖字数按选段并集计数，间隙边缘空白不要求补选。场次选择弹层跟随抽屉。保留项目专属图片向共享库直接写入时的 403，成功路径使用独立测试图片。
- 测试环境。历史恢复使用受租户限制的会话准备样本。共用章节浏览器入口检查端口占用、退出时终止本轮子进程。分别模拟身份切换和同一主体撤权，避免把只读旧窗当作可续写窗口。

## 验证范围

以下为集成过程分批验证，部分用例重叠，不累计为一次冻结版本验收。仅使用隔离数据和本地受控提供方。

- MySQL 8.0.39 临时库迁移至 `69ad3f92bc11`。定向 6 项通过。另逐例建库，交付、查证期间资料变化、同秒历史、接管、人工保护、重放等 11 项和额度竞争 9 项各三轮，共 38 次通过。
- 受控 Agent 查证、新增证据、迟到依据和独立样本相关检查 20 项通过。历史失败清单按现有节点及参数展开复跑 133 项通过。
- 后端常规回归从合并点启动，执行 `pytest -q tests --ignore=tests/agent_validation -m 'not integration' --tb=short -ra`。2416 通过、72 跳过、184 未选、5 警告、1 失败。唯一失败为 `test_restore_keeps_existing_plan_take_and_media_protection` 准备数据时未绑定租户。修复后重跑历史 31 项通过。最终定向重跑 `test_chapter_history_api.py`、`test_chapter_one_shot_tasks.py`、`test_chapter_access.py`、`test_story_fact_access.py` 共 154 通过、4 未选，包含该失败项。没有把定向复验改记为全套重跑。
- 后端 Pylint 10/10，应用实际返回的 OpenAPI 与前端文件逐字节一致。前端 `pnpm run typecheck`、`pnpm run test:unit` 均通过。
- 浏览器复跑通过的脚本包括 `chapterAccess`、`chapterLateAnalysis`、`chapterDraftRecovery`、`chapterLegacy`、`chapterRelocation`、`chapterStoryFacts`、`chapterOwnership`、`chapterFactEntries`、`chapterFactDraft`、`chapterFactCitations`、`chapterFactHistory`、`storyboardDraft`。覆盖身份切换、同一主体撤权、跨窗口接管、损坏暂存、资料权限、人工判断及历史。另有 `chapterFactLayouts` 的 40 种布局通过。
- 修复提交 `dd71e17b9`，预览时序测试调整 `0fd9dede3`。放弃创建后，隔离库可查任务已取消，原任务状态与结果两个公开入口均返回 404。首次交付竞争、项目专属图片拒绝、库图片导入、分组与参考图预览经 `chapterDelivery.browser.mjs` 整条重跑通过。此前在预览稳定前按 Escape 超时，改为等待图片加载、关闭控件可交互并检查遮罩消失，末段独立复验三次通过后再跑完整流程。

## 仍未放行

S02d 第 79 票未覆盖的同版全域证明继续保留。S06d 第 64 票整体仍受阻。旧契约七稿误采、独立短章目标 0/2、F637 三请求内自主补齐 0/6 的原结论均未改写。四请求修正与五请求确认各 6/6，不能替代三请求内自主完成。S02c 第 32 票、历史第 80 票、81～84 及 Q64 的既有判定保持原样。本次未评估真实语义、未清理实际数据、未启动 S06e。
