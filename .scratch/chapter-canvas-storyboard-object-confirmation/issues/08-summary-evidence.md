# 08: 卡片摘要与本场依据

**What to build:** 卡片按优先级显示摘要，详情可高亮、定位、复制本场原文。

**Blocked by:** 07

**Status:** ready-for-agent

Resolution: completed

- [x] 卡片只取一段摘要，按本场描述、形象描述、可靠原文摘录、「暂无描述」依次回退。本场最多两行，全场最多三行，截断不改变正文。
- [x] 详情展示两项完整描述和完整本场原文，可靠选段持续高亮，可主动定位、选择复制。没有可靠选段时不猜测出处。
- [x] 真实浏览器在两个成员和不同批次间往返，验证阅读位置按成员与批次恢复，长文本不遮挡末项操作。

对应本规格用户故事 61、62。

## Comments

- `69e2f0f7d` 已合入 `codex-object-delivery`。chapterObjectDescription、chapterObjectReading、storyboardAppearanceDescription 和类型检查通过，覆盖摘要回退与原文阅读恢复。
