# 04: 更新候选按已采用统计

**What to build:** 重新提取产生新文字时，让创作者看到原对象仍在使用，并能识别尚待处理的更新。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 同一场次对应的已采用对象和更新候选在全场仅有一个节点和一张卡，显示「已采用」及「有更新」。仅同名的新成员不会取代原对象。
- [x] 已采用计数包含该对象，未采用不重复计数，待核对按组去重。不能将更新当成新增对象预选或批量采用。
- [x] 参考主图失效时仍可发现文字更新，保留已确认归属。本场可继续分别查看正式对象与更新候选。
- [x] 浏览器经实际重提任务验证名称变化、描述变化、内容相同及同时存在主图问题的情况。重读草稿确认核对前仍使用已采用内容。

对应本规格用户故事 60、61、65。

## Comments

- `codex-membership04`（`a29cb736f`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 chapterObjectDescription。
