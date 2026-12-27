# Standards

固定点为 3d074dc0d 到 0239504f4，308 个变更文件，无未跟踪文件。已读取差异、提交列表及适用规范，按只读审查要求未运行构建或测试。以下按根因计数。同一问题的不同写入点分别列出。

### 硬性违反

1. **P2 业务服务直接修改任务行，绕过统一写入口。** `docs/development/architecture/task-execution.md:5` 明确“其他服务不得直接创建、修改或删除 Task 行”。以下是本轮引入或改动的 ORM 属性写入。现有 `backend/tests/architecture/test_generation_worker_boundaries.py:7–35` 检查构造、批量更新和删除、Worker 直接赋值状态，未覆盖这些服务内的实例赋值。
   - `backend/app/services/directing/storyboard_failure_execution.py:17–21,54–61` 的 `task.execution_progress = {**progress, 'failure_feedback': ...}` 在业务服务内写入失败卡预占与回执并自行提交。
   - `backend/app/services/directing/storyboard_pending_execution.py:32–45,85–86,112–113` 的 `task.execution_progress = {**progress, 'confirmation_feedback': ...}` 及 `task.execution_state = ...` 在调用 save_usage 前已写任务和操作累计。该函数在预占和迟到回执两处被调用。
   - `backend/app/services/directing/storyboard_dialogue.py:196–200` 在 answer_storyboard_question 返回后又直接赋值 `task.storyboard_interaction = {**state, 'feedback_receipts': ...}`。
   - `backend/app/services/chapters/storyboard_objects.py:401–405` 直接改 `task.input_snapshot` 后调用 `chapters/source_execution.py:147–153` 的 freeze_preparation 重写租户、操作根与进展。此处调用来自业务服务，不能仅依赖 TaskService 内的调用约定。
   - `backend/app/services/chapters/storyboard_generation.py:932–933` 保留并修改了既有直接写法 `task.input_snapshot = {**task.input_snapshot, 'chapter_request': ...}`。这一个写点在基线已存在。

   建议由 TaskService 在同一事务内接收业务结果和增量，维护任务快照、原卡回执和执行进展。业务服务仍负责判断解释、重试和整理的业务含义。

2. **P2 整理交付的失效规则已变，架构文档仍指导部分采用。** `backend/app/services/chapters/storyboard_organization.py:564–593,635–637` 沿归属及共同提议传播变化，再执行 `if keys & changed: reasons.update((key, 'expired') for key in keys)` 并跳过整组。若三名成员中一名换批，关联组余下两名也不会继续采用。`docs/development/architecture/chapter-division.md:32` 仍写“若组内部分成员已被人工处理或换批，使用剩余成员重新校验跨场证据”。按 `docs/development/standards/development.md` “接口与文档同步”第 2 条，改变已记录的架构或状态语义时应同步修订，需写明关联组整体失效及独立组继续处理的边界。

### 判断项

3. **P2 possible Duplicated Code**。新增的 `backend/app/services/directing/storyboard_pending_execution.py:80–85,100–109` 重写阶段用量结算，`additional['unavailable'] -= 1` 和 `additional[side + '_tokens'] += usage[side] or 0` 与 `backend/app/services/chapters/editor_usage.py:33–41` 的 `stage.unavailable += int(usage["input"] is None or usage["output"] is None)` 已出现差异。前者只要有响应就消去缺报计数，也没累计可信缓存或设置 *_reported，`directing/task_budget.py:418–421` 会把没有实报标记的阶段 token 置空。建议共用阶段统计，覆盖缺报、明确零值和有缓存的响应。另一个重复点是 `storyboard_failure_execution.py:38–40` 与 `storyboard_pending_execution.py:63–66` 的 `has_extra_context(body)`、`body.get('n', 1) != 1` 及 messages/input 二选一。可共用最终报文检查，分别保留两类卡的不同授权。
4. **P3 possible Repeated Switches**。`backend/app/services/task_service.py:284–304` 的 `'storyboard_limits' if storyboard_entry(row) else 'note_limits' if note_entry(row) else ...`、`backend/app/services/chapters/source_execution.py:137–144,382–383` 的 `if storyboard_entry(task)` 和 `note_entry(row) or object_entry(row) or storyboard_entry(row)` 分别决定冻结字段、断点与发请求的准入。增加任务类型需要逐处维护，漏一处会发生冻结后无法按相同规则读取。建议统一准备任务类别判定，沿用现有各类不同的额度和作用域。
5. **P3 possible Data Clumps**。`backend/app/services/directing/storyboard_failure_execution.py:31` 和 `storyboard_pending_execution.py:53` 均以 `(db, task, submitted, card, basis, profile, body)` 接收同一组参数。可将同一份模型请求的 basis、profile、body 一起传递，减少两个入口在选模和最终报文间传错参数的风险。

其余九类基线未发现足以单列的问题。工作台使用 AntD 输入和按实例选择 WorkbenchButton 符合 workbench-design.md:38，未作为异味。按项目规则跳过工具即可强制的检查。审查来源按 AGENTS.md、review-sources.md 触发，另含 GLOSSARY.md、开发与交互及提交标准、后端、前端、OpenAPI、两份贡献指南、任务执行与模型解析、章节、分镜、共享画布、资产、数据库、六部门契约及测试入口。以下保留技能第 3 步的完整判断基线。
On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads *what it is* → *how to fix*; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.
