# 02: 候选编辑与暂存

**What to build:** 文字停输或失焦自动暂存，明确选择立即保存，重开仍待确认。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 在本场或全场修改待确认名称、本场描述，停输约 800 毫秒或失焦后暂存。选定归属、参考或清除参考立即暂存。
- [x] 暂存后切换入口、刷新和重开均读回同一候选的最新内容，未确认内容不成为分镜依据，不撤下已有成果。
- [x] 真实浏览器连续输入后切换对象并模拟保存失败，能辨别未保存内容，重试后重读不串场、不写入其他批次。

对应本规格用户故事 7、66。

## Comments

- `f0614aa92` 已合入 `codex-object-delivery`。chapterCandidates 验证停输、失焦、失败重试、移动、换图、并发拒绝与重开，类型检查通过。
