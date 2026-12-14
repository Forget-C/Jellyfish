# 04: 完整查看已选与返回

**What to build:** 从提交操作旁临时查看所有实际已选对象，退出后恢复原来的查询和浏览位置。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 正常入口显示「查看已选」，存在隐藏项时显示「筛选外 N」。进入后临时忽略原筛选，保留完整组内上下文，明确哪些成员实际选中。
- [x] 浏览器验证选中 12 个、筛选隐藏 4 个和全部隐藏两种情况，进入后均可核对全部 12 个对象。正式采用总数与真实选择一致。
- [x] 取消最后一个选择后保留「暂无已选对象」空态及主动返回入口。退出后恢复原搜索、筛选、分组、详情和滚动位置，保留期间主动变更的选择。

对应本规格用户故事 26、53、54。

## Comments

- `codex-oe04`（`8fe6bd78e`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterCrossEdits、chapterObjectFilters。
