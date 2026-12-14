# 07: 父子状态去重与异常优先级

**What to build:** 共同的归属问题集中在父级，成员次行保留真实采用状态或最需要处理的一项问题。

**Blocked by:** 02

**Status:** ready-for-agent

Resolution: completed

- [x] 同名组跨 6 场仅因归属待核对时，父级标一次待核对，子级显示场次与实际采用状态，不放宽采用限制。
- [x] 独立状态按待修正或暂存失败、重提中、参考失效、有更新、已采用或待采用的顺序显示。未保存圆点独立存在，悬浮、聚焦和详情可查完整问题。
- [x] 浏览器让文字更新与参考失效同时存在，解决一项后另一项仍可见。两行文字和操作位置不因状态数量跳动。

对应本规格用户故事 30、31。

## Comments

- `codex-oe07`（`70aaecf8f`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterPendingGroups、chapterObjectFilters。
