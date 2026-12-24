# 第 79 票双轴审查与修复

## Standards

以 `41aedcb49` 为基点，HEAD 为 `d8f72519c`。188 个提交，618 个文件，新增 18,728 行，删除 3,388 行，无未跟踪文件。按审查来源索引和两份贡献指南做静态审查，重点核对接口、受限会话、画布恢复与文档。大范围变更采用差异扫描和重点文件追踪，未逐行验证全部测试或运行构建。

### 规范问题

1. **高 · 项目降为只读后，画布恢复弹窗会挡住正文，原发起人也无法查回执。** `front/src/pages/aiStudio/generationCanvas/useGenerationCanvasEditor.ts:155–175,371–419` 加载本机稿后设置 recovery，查询保存、分镜和审批回执前统一要求 `ownership.canEdit()`。同目录 `GenerationCanvasWorkspace.tsx:319–330` 的“核对画布内容”设置 `closable={false} footer={null}`，没有关闭处理，恢复和使用服务器内容两个按钮都依赖编辑权。“核实运行请求”也被禁用，`useGenerationCanvasRuntime.ts:128–140` 在区分查询和重新提交前就拦截只读用户。窗口重新聚焦触发只读降权时，`useCanvasEditOwnership.ts:164–165` 会同时关闭这两个条件。后端 `backend/app/api/v1/routes/studio/generation_canvases.py:235–240` 只要求 read。依据 `docs/development/architecture/generation-canvas.md:9–11`、`docs/development/design/identity-and-access.md:128,156` 和 `docs/development/standards/workbench-design.md:131`，需允许按读权核实本人回执，弹窗可退出。建议将查询和展示与恢复写入、清理及再次提交拆开。补测有本机稿和待核实命令时降权，验证能关闭、能查询、无写入且本机稿仍在。
2. **中 · 建章路由承担业务版本检查和数据库冲突识别。** `backend/app/api/v1/routes/studio/chapters.py:125–126,142–152` 在预览和建章重复检查 `project.draft_instance_id != body.project_instance_id`，还直接解析 SQLite 的 `UNIQUE constraint failed: chapters.id` 和 MySQL 的 `1062`、`PRIMARY`。依据 `docs/development/standards/development.md` 代码规范第 4 条及 `docs/development/guides/backend.md` 路由与服务分工，建议将项目实例校验放到共用服务，保留正式提交时的锁，将主键冲突识别放在写入服务，路由只映射对外错误。
3. **中 · 实验室会话归属写入和列表编排仍在路由。** `backend/app/api/v1/routes/studio/experiment_sessions.py:49–63` 新增 `owner_user_id=db.access.principal.user.user_id`，在路由构造会话及执行 `db.execute(visible_experiments(db).where(...).order_by(...))`。依据同一规范第 4 条，新增的创建人绑定、按类型筛选及排序查询应由实验室服务执行。此处仅针对本轮改动，原有事务代码不另计。
4. **低 · 模型设置的对外说明仍称全局单例。** `backend/app/api/v1/routes/llm.py:389–412` 变更读写权限后仍使用“获取模型全局设置（单例）”“更新模型全局设置（单例）”，已传播至 `front/src/services/generated/services/LlmService.ts:548,559`。实际按租户唯一，普通成员仅获部分设置，更新限管理员。依据 `docs/development/standards/development.md` 代码规范第 5 条及接口与文档同步第 1 条、`docs/development/architecture/llm-default-model-resolution.md:7,27`，应更新后端摘要与 schema 说明，再同步生成物。
5. **低 · 身份基础的实施状态已失真。** `GLOSSARY.md:44` 仍标注“待实施”，`docs/development/design/identity-and-access.md:3` 仍称“待实施和验证”。本次已新增 `backend/app/core/identity.py`、`backend/app/api/v1/routes/users.py` 等实现并在票据记录验证结果。依据 `docs/development/standards/development.md` 接口与文档同步第 2 条，建议区分已落地范围和待验收项。

### 判断性建议

6. **可能的 Duplicated Code。** `backend/app/services/chat/lab_access.py:50–56` 与 `backend/app/services/llm/task_dispatch.py:115–121` 的授权回调都使用 `if asyncio.get_running_loop() is loop: await verify(body)` 和 `await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(verify(body), loop))`。可仅复用跨事件循环调度部分，两处业务授权保持独立，避免未来只在一侧修改取消或异常传播行为。

共 6 项，含 5 项规范问题、1 项判断性建议。最严重的是项目只读后无法退出画布恢复弹窗或核实原回执。

## Spec

只读审查 /private/tmp/jelly-s02d-access，从 41aedcb49e58883dbec083a71b9c2132558f43da 到 d8f72519c 共 188 个提交、618 个变更文件，无未跟踪文件。对照 .scratch/identity-and-access/spec.md、相关分票及 docs/development/design/identity-and-access.md，沿租户查询和写入、文件读取及存储、任务领取和回查、浏览器暂存、旧任务承接与同秒重建路径做静态抽查。未运行构建或测试，以下为代码推导出的复现条件。

1. **高 · 同号新章仍能读取和采用旧章节的导演任务。** spec.md:109「原对象删除后重建同号对象也不能继承旧任务、授权、审批、回执或暂存」。backend/app/services/studio/task_retirement.py:42–48 会标记旧 directing_chapter 任务，但 backend/app/services/directing/workspace.py:51–53、division_history.py:55–69、96–97 和 shooting_preparation.py:121–123、155–178 查询时都忽略 target_removed。旧章仅运行分析，尚未保存场次或划分版本时即可删除并重建。新章工作台会列出旧任务，分析详情和拍摄检查会返回旧原文。正文、解释和空场次基线一致时，division.py:91–104 还会接受旧成功任务作为新划分来源。应在所有这些读写入口排除已删除目标，并回归不同正文读取、同正文采用和新任务正常执行。

2. **高 · 手工划分预览凭据可跨章节实例提交。** issues/65-reused-identifiers.md:15「旧工作不能对新目标执行或交付。」backend/app/services/directing/division.py:88、200–204、266–276 用原文摘要验证正文，用当前版本、草稿及影响等计算预览令牌，未绑定章节实例。对没有场次、版本或任务的章进行首次手工划分预览，不保存，删除后同号同正文重建。原保存请求仍能通过当前章权限、空基线和预览令牌校验，直接在新章创建场次。这条路径没有来源任务，过滤 target_removed 仍无法阻断。应把当前章节实例绑定到预览令牌，并验证旧令牌冲突、新预览可保存。

共 2 项，均为同号重建保护未覆盖的行为。最严重的是旧章分析原文和结果可经新章读取并采用。未确认额外扩展范围。

## 修复与复验

审查固定起点为 `41aedcb49e58883dbec083a71b9c2132558f43da`。上述两份原始报告保留候选提交处的文件行号。参见[故事矩阵](79-matrix.md)、[双库复验](79-v6.md)及[集成票据](../issues/79-integration.md)。以下专项计数有重叠，不与全量相加。

### 同号重建

在 directing/test_chapter_task_migration.py 中实际观察到旧章两个已退役任务仍列入新章。在 directing/test_access.py 中同号同正文重建后旧手工预览仍可提交，响应 200。工作台、分析详情、拍摄检查和划分来源均排除已删除目标，预览令牌绑定章节实例。两文件同条件复测 17 项通过，覆盖旧结果不可读、不可采用和新预览可提交。

### 规范问题与建议

1. 真实 Chromium 在只读降权后等待核实保存按钮超时。现可退出和重新打开核对窗口，按读权查询保存、分镜、审批和运行回执，恢复、清理和重提仍需编辑权。canvasDraftOwnership.browser.mjs 首次复测的准备请求在只读下被拒 403，改为恢复写权后经公开接口保存，再降权查询。复测通过，保存查无回执、已有回执和运行查无回执均保留两份本机记录，页面无首次写入，Escape 可退出。未逐一复现只读下分镜、审批的正反样本。generationCanvasSave 和 generationCanvasRuntime 另以独立端口及缓存运行通过，后者记录两次受控调用。
2. 建章预览及提交共用章节历史服务的项目实例检查，正式提交保留锁，服务识别主键冲突。
3. 实验室会话创建、归属、按类型筛选和排序移入实验室服务。
4. 按租户及成员可见范围更新模型设置摘要与 schema。因本机默认端口被占用，用隔离应用的 ASGI 请求取得 OpenAPI，再运行 openapi:gen，同步两份模型和 LlmService。
5. 术语表与专题设计已区分实施与验收状态。
6. 采纳建议，复用 on_dispatch_loop 调度，保留两处各自的授权判断。

### 原回归失败与处理

后端首次全量 2402 通过、230 跳过、8 失败、4 警告。单取 8 例全部复现，第一轮修复后仍有审批两例和迁移一例失败。

- 画布部分审批的两种迟到组合未返回实际回执。只修订其他组时，原提案仍待落地的已签发组按原版本核验，保留权限与内容冲突检查。
- 历史迁移 54af873a1f02 调用现行文件服务触发租户会话拒绝。改用迁移当时已有字段恢复空视频卡引用，移除仅供该迁移使用的业务服务，不创建处理任务。该旧样本在 SQLite 复测，双库空库迁移另见 V6。
- 修正五例夹具。数据库基线用例先断言跨项目文件引用被拒，再独立上传可用来源。画布用例绑定实验室会话租户和所有者。实验室图像及视频用例使用实际文件路径。旧剧本任务用例经受限会话准备数据。

原失败节点与审批专项复验 14 通过、3 跳过。扩大到导演、章节、审批、实验室和任务调度等相关测试后 84 通过、7 跳过、2 警告。后端完整复跑结果以集成票据为准。

前端初次单测缺失六条英文资源，工作区最近画布测试未绑定当前用户。补全英文并让测试通过同一模块图加载当前用户和工作区，上下文不明时不落盘。两文件单测复测通过。Node 24.22.1 下 test:unit 全量与 typecheck 均退出 0。浏览器日志仍有 Vite 动态导入分析和 Node 弃用提示。

### 追加复验

[浏览器复验](79-browser.md)补齐了分镜及审批回执正反样本。独立场次画布只在重新聚焦等事件后核实项目权限，导致只读用户直入时看不到核实入口。canvasDraftOwnership 新增直入断言，修复前等待核实按钮超时。现于身份就绪后检查项目权限，结果返回前保持只读。原条件复验通过，恢复写权后也可继续处理原稿。前端单测首次因临时端口副本未登记触发清单校验，移除临时副本后全量 test:unit 和 typecheck 均退出 0。后端未变，另见[迁移与执行复验](79-mysql.md)。

### 建章请求回归

在 `9165ed1d7` 的后端全量中，2413 通过、238 跳过、3 失败、5 警告。失败均在 test_tenant_requests。建章项目核权下移后，章节与制作请求夹具遗漏显式策略，另有未绑定的 AsyncSession 在核验主体前查询项目，随后访问不存在的 access 属性。

- 建章预览与正式建章共用的项目检查在查库前调用 request_initiator，未绑定即拒绝。仍在项目锁内核实创建资格。仅该文件的测试主体显式复用原有操作策略，并补测策略缺失时拒绝。未改全局策略、数据库结构或其他服务。
- SQLite 下 test_tenant_requests、test_tenant_access、test_chapter_access 和 test_chapter_save_mysql 合计 13 通过、8 跳过。独占临时 MySQL 8.0.39 READ COMMITTED 从空库正式迁移至 69ad3f92bc11，test_tenant_requests 5 通过。再用新空库联跑 test_chapter_save_mysql 与 test_tenant_requests，11 通过，含前述 8 个跳过项。两轮容器均已清理。Pylint app 10.00。最终全量另见集成票据。
