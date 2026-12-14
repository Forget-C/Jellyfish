# 03: 概览三态全选

**What to build:** 在正常分组概览标题行直接选择或取消本组可采用候选。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 复选框准确表达未选、部分选中和全选。没有合格候选时隐藏，比对时只显示归属选择。
- [x] 全选与取消覆盖本组所有合格候选，排除正式成员、只读、更新及冲突项，不影响其他组、批量参考范围和生成勾选。
- [x] 浏览器跨组操作后核对正式采用总数、本场与全场勾选及重开结果。单纯勾选不触发离开保护或改变已有成果。

对应本规格用户故事 25、64。

## Comments

- `codex-oe03`（`62c70bf97`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterPendingGroups、storyboardPartial。
