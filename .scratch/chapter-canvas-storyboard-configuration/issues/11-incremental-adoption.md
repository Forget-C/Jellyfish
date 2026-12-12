# 11: 单场和跨场增量采用

**What to build:** 只更新确认的对象，保留漏提对象和剩余候选，支持分批核对和放弃剩余项。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 单场和跨场确认只处理本次选定项。新增对象追加到本场，已有对象未被本轮提取发现时仍保留原描述、资源和身份。
- [x] 采用一部分后其余候选可继续核对。跨入口重读时处理过的项不重复出现，可放弃剩余候选而不撤销已采用内容。
- [x] 只采用文字描述也有效。未选项不被当作删除指令，变更已确认依据前沿用影响核对，取消不修改草稿。
- [x] 真实浏览器在 8 项候选中先采用 5 项，重开仍余 3 项，再从另一入口采用和放弃剩余项，核对原有对象、结果与引用。

对应本规格用户故事 20、22、25。

## Comments

- `codex-scfg-11` 已合入 `codex-chapter-canvas-storyboard-configuration`，验收修订 `fbcbb642`。chapter-identity 验证跨场分次采用后待处理数从 8 降至 5 再降至 3。
