# 05: 本场原文与场内预览

**What to build:** 本场与全场的对象详情直接展示本场原文，卡片轻量预览也只取所属场次的上下文。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 取本方案采用的原文版本和当前场次范围，显示「本场原文」及字数，移除详情内重复的独立摘录和整章展开入口。
- [x] 文字只读、能选中复制，保留段落与换行。使用 14px 正文、1.7～1.8 行高、12～16px 内边距和 8px 圆角浅色阅读区。
- [x] 手动添加且未关联依据的对象也从本场开头展示。保留手动添加时选择本场原文片段的能力。
- [x] 浏览器以相邻场次含相同称呼的章节验证两个入口的显示和复制结果。首尾依据的卡片预览不越过场界，不改写草稿原文。

对应本规格用户故事 18、19、20、38、44。

## Comments

- `codex-oe05`（`ea359673c`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterObject、storyboardManual、storyboardUnquoted。
