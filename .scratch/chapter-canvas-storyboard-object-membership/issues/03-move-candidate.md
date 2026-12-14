# 03: 候选移入已确认组

**What to build:** 从左侧「移动到分组」将候选直接归入其他场次的已确认组，自动暂存独立归属决定。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 成员行预留移动入口，悬停、聚焦、选中或触控可发现。桌面约 300～340px 的选择面板显示当前称呼，固定搜索和底部操作，中间独立滚动。
- [x] 在整份草稿搜索组名和本场称呼，排除异类、当前组和未确认多成员组。可靠线索或精确匹配优先，其余按首见排序。类型图标和两行摘要可展开核实场次、称呼。
- [x] 同场冲突目标禁用、说明原因并支持定位。无匹配和无可用目标分别提示，可清除搜索。选定可用目标直接反馈，无二次确认。
- [x] 浏览器从筛选结果移入筛选外的重名目标，重开核对归属已暂存，本场文字、参考、采用状态、主动取消的勾选和生成范围均未改变。

对应本规格用户故事 17、18、19、22、28。

## Comments

- `codex-membership03`（`fba2d7853`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink、storyboardDuplicate。
