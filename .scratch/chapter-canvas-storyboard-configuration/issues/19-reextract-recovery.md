# 19: 重提期间保留有效候选

**What to build:** 重提期间旧候选只读、已采用对象仍可改，失败或取消后恢复，迟到结果不能覆盖新内容。

**Blocked by:** 11

**Status:** ready-for-agent

Resolution: completed

- [x] 重新提取期间保留最近一批有效候选并设为只读。已有采用内容仍可查看和修改，新任务不得清空本场或阻断无关工作。
- [x] 成功后才用新批次替换旧候选，并按最新采用内容核对差异。失败或取消后旧候选恢复可操作，已明确放弃的候选不复活。
- [x] 真实浏览器经实际 Worker 验证重提时修改已采用资源，分别让请求成功、失败及取消，检查新旧候选、保留的对象和分镜成果。
- [x] 通过公开接口配隔离 MySQL 交错重提、采用和取消后的迟到结果，验证过期批次不能覆盖新内容或重复采用同一对象。

对应本规格用户故事 7、24、38。

## Comments

- `codex-scfg-19` 已合入 `codex-chapter-canvas-storyboard-configuration`，验收修订 `fbcbb642`。chapter-reextract 和隔离 MySQL 验证重提、同时采用、取消及迟到结果。
