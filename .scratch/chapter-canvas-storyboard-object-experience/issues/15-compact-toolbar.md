# 15: 工具栏收纳与窄屏切换

**What to build:** 按可用宽度收纳查询条件，保持单行工具栏和窄屏切换面板的浏览能力。

**Blocked by:** 13、14

**Status:** ready-for-agent

Resolution: completed

- [x] 中等宽度合并三个下拉框为「筛选」及生效条件数，保留搜索、重置和进度。根据实际可用空间及文案决定收纳，查询条件不因收纳丢失。
- [x] 窄屏主行保留切换对象、待核对组数和下一组，搜索、筛选、采用统计收入切换面板。面板只浏览选择，进入概览或详情后才能修改，取消回焦原入口。
- [x] 浏览器覆盖中英文长文案、长数字、触控及键盘。触屏热区至少 36px，跨宽度切换保留当前选择、编辑和只读边界。

对应本规格用户故事 24、59、60、63。

## Comments

- `codex-oe15`（`7e559d2be`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterObjectDescription、storyboardObjectLayout。
