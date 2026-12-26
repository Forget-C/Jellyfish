# Standards 轴原报告

审查点 202b7220f → 176216f18。只读执行 git diff --merge-base 202b7220f、git ls-files --others --exclude-standard（空）、git log 202b7220f..HEAD --oneline（108 提交）。183 文件含 47 票、47 份证据、迁移、应用和测试。全差异扫描含 Markdown 相对链接、票据状态和评论区、Python 函数及跨段重复，重点人工核对执行路径及验收材料。未逐项复跑，以下测试结果均引用既有记录。跳过 hook、lint 和已有架构测试机械检查项。

依据包括 AGENTS.md、GLOSSARY.md、docs/agents/issue-tracker.md、triage-labels、review-sources、development、documentation、commit-convention、两处 contributing、backend、openapi、task-execution、generation-labs、database-migrations、llm-default-model-resolution、chapter-division、生成画布相关章节、前端检查入口及 .scratch/agent-execution-adapters/spec.md。大小写无关查找未发现其他 CONTRIBUTING 或 CODING_STANDARDS。票据和证据按任务产物处理。未发现新增断链。

## 项目要求与回归（4 项）

1. **P1 已证实本次迁移引入常规测试失败。** backend/alembic/versions/c02e02000002_task_execution_progress.py:13 新增可空列，backend/tests/test_access_migration.py:48,54 保留升级前整行，却仍要求升级后 SELECT * 等于 `(*task, "default", "admin", 1, None, 0)`。证据 .scratch/agent-execution-adapters/evidence/47.md:162–170 明记“旧记录迁移对照一项多出一个 None”，46.md:54 的空库复升不覆盖该旧库升级。development.md「标准完成状态」要求“按变更影响范围完成项目必要检查”。按原列名比较所有旧数据，单独断言新增 execution_progress 为 SQL NULL 和既有新增字段初值，复跑该升级用例。未发现旧记录丢失证据。全量另有失败，不能由此一项解释全部。
2. **P2 精简重试公开失败语义未同步。** backend/app/services/task_service.py:315–325 新增无 operation_root 时 409 task_retry_basis_unavailable、未决时 409 dispatch_pending。backend/app/services/chapters/tasks.py:182 经该服务处理公开重试。backend/app/api/v1/routes/studio/chapters.py:43–52 及 front/openapi.json:1 的 retry_chapter_simplification_task 仍只描述“沿用原先受理的章节精简输入创建新任务。”响应只列 201、422。development.md:32 明列“接口语义变化时，同步受影响的后端实现、OpenAPI 和前端 generated client”。补充这两个条件及用户处置方式，在当前后端执行 pnpm --dir front run openapi:update 并核对生成差异。此处针对实际新增拒绝条件，未把内部 JSON 变更视作 schema 变化。
3. **P2 重启处理与任务架构相反。** backend/app/services/task_service.py:1310–1321 将未取消的精简任务改回 queued / recovering_simplification，:427–430 保留截止时间，backend/app/task_worker.py:385 进入恢复；docs/development/architecture/task-execution.md:116 仍称“旧进程的其他 direct 执行和未到达提交边界的无 ID 任务标记中断失败”，:118 只说明显式重试。development.md:33 要求“改变已记录的架构、契约、状态语义、页面职责时，同步修订对应文档”。补列同任务重领、已有响应的再核验、未决拒绝重发与显式新任务的边界。
4. **P2 供应商公共回调缺少行为契约。** backend/app/core/contracts/model_provider.py:12–24 从授权后返回 None 改为可返回异步回执函数，唯一说明仍为“绑定适配器所用的服务地址和凭据”。backend/app/core/integrations/openai/chat.py:105–119、responses.py:104–122 依据返回值决定受控发送和是否允许自动重试。development.md:11 要求“新增或修改公共接口、非显然业务规则、复杂函数或类时，注释说明职责、约束与必要的参数/返回值”。在共享契约写清授权输入为最终请求、返回 None 和回调的差别、未发与未知的判据、结算失败后的禁止重发边界。

## Fowler 基线（仅建议，3 项）

- possible Duplicated Code。backend/tests/agent_validation/lab_compaction.py:51–61、127–137 相同的 handler、profile 和 SQLite 能力写入。可抽取只接受 database 与 limits 的设置函数，避免两组压缩样本的流能力配置分叉。
- possible Data Clumps。backend/app/services/chat/laboratory.py:203,211,218,252,297,307 将 generation、watermark、previous 反复按位置传递，在预占、回执和提交时共同定义“同一历史”。可用一个局部不可变记录携带三项，保留各边界真实重读。
- possible Primitive Obsession。backend/app/services/task_service.py:427,429,1318 与 backend/app/task_worker.py:385 各自硬编码 "recovering_simplification"。可沿用已有阶段常量风格，避免拼写不一致使恢复走普通发送路径。

其余逐项未报。Mysterious Name 未见影响理解的新增名称。Feature Envy 由服务编排 ORM 符合项目分层。Repeated Switches 两协议事件类型和处理不同。Shotgun Surgery 跨层接入属职责分工，阶段字面量已单列。Divergent Change TaskService 的新增行为均围绕生命周期。Speculative Generality 未见可确认无消费的扩展。Message Chains SQLAlchemy 查询为框架惯用写法。Middle Man 授权包装保留线程切换、取消或调用约定。Refused Bequest 未见新增实现忽略大部分父契约。

同应用树 6a2064eea 到审查点 backend/app 无差异。47.md:162–172 自报 Pylint 10/10，全量 2929 通过、13 失败、248 跳过，单独复现 10 项，尚未整体验收。未将全部失败判成本次引入。
