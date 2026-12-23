# 35: 独立事实局部采用

**What to build:** 交接、持有变化与人物陈述各按依赖生效，缺归属时仍能使用独立部分。（S06d 用户故事 14、93、103、104、105、107）

**Blocked by:** 16, 20, 23

**Status:** ready-for-agent

**验收边界**　用真实浏览器从章节「故事理解」经公开接口验证采用、查看与重读。用 S06c 实际产出，智能操作接隔离库、实际 Worker 和本地受控提供方。难以穷举的边界用 S02a 无模型 V1 复用 S06a 契约补验。专题对照 T01、T03、T16。

- [x] 一次交接中只缺拥有端点时，保留有据的动作、联动持有变化和独立陈述，暂缓拥有及依赖它的判断。
- [x] 若不确定是哪副眼镜，保留能够单独证实的动作，暂缓依赖该物件的变化。必要的旧持有结束和新持有成立同成同败。
- [x] 通过任务和章节重读分别核对候选、已验证进度、实际采用及待查原因。已停止、达到目标、实际生效和语义质量可分别判断。
- [x] 同组重试与取消不造成单端生效或重复记录。未决不扩散到同段其他无关事实。

## Comments

### 独立采用、排队取消与补交

- 基于 2f627d1e6，快进至 S02d 节点一 0e278127e。运行 `node front/tests/chapterPartialAdoption.browser.mjs`，从 Chrome 已有章节进入故事理解，经公开任务、隔离 SQLite、实际 Worker 与本地受控提供方完成分类、全文身份、逐处指代及事实分析。沿用 01 的任务与章节保存授权，无新入口。
- 故事 14、93、103。T01、T03、T16 变体在同一段分别设置两位可能的物主、两副可能的眼镜。前者保留递交和一整组持有起止，未采用拥有关系。后者原来丢失整次递交，修复后保留两位已明确的行动者，未建立任一持有端。阿旧的陈述独立可读。两处均保留多候选原因。V1 的 `test_story_adoption.py` 核对依赖传递、原文留白、分析遗漏与停止的区别。
- 故事 104、105、107。任务成功，候选三件行动、两次转移、一项关系。结构核实一组转移，三件行动实际采用，目标未完成且语义未经确认。暂停 Worker 后排队取消，章节结果保持原状。再试同组无新增，保存后重读事件及待辨原因一致。公开任务补交物件及持有两端原先重复新增事件，现补入原事件并保留同段另一件交接。
- 此处验证单批和排队取消。运行中断与恢复归 42，单次分析撤销归 46，未覆盖真实模型、撤权或 MySQL 并发。受控提供方提交的语义不能据此认定自主判断正确。
- 后端 `tests/agent_validation/test_{chapter_story_facts,chapter_relations,story_adoption,reference_use,story_events,handover_periods}.py` 81 项通过。Pylint 10.00/10，前端类型检查通过。
- 与 32 合并后在 dbf8acc6e 同版复验 `chapterPartialAdoption.browser.mjs` 和 `chapterOwnership.browser.mjs` 均通过。后端 `test_{chapter_relations,fact_coverage,story_conflicts,story_information,story_adoption,handover_periods,chapter_story_facts}.py` 93 项通过，最后一文件仅选交接端点与首次交付两例。

### 7c23073e0 审查后补验

test_replay_does_not_merge_distinct_occurrences 中补交上集回顾后，仅第一处行动计为新增，重交不再计数。test_story_fact_access 的 remove 分组实际移除并重交，任务正常结束，protected_relations 标记第 0 条，applied 为假，章节未变化，未建立新的撤回记录。

### 47bef4925 无增量重放复验

Chrome 运行 `chapterPartialAdoption.browser.mjs`，从已有章节经隔离 SQLite、实际 Worker 和受控提供方完成上游分析、事实采用及保存。取消排队的重查后重放相同结果，原脚本点击禁用的保存按钮超时。复验公开回执 `applied=false`、`unchanged=true`、无新增事件，页面显示「本次未改变剧情事实」，保存禁用。重读未产生待保存理解，版本、历史列表、已有事件与待核对记录不变，未新增关系。
