# 19: 窄屏和极矮窗口详情

**What to build:** 手机纵向查看详情，极矮窗口仍可操作标题、原文和正文末尾控件。

**Blocked by:** 18

**Status:** ready-for-agent

Resolution: completed

- [x] 窄屏按名称、描述、项目参考、同组参考、本场原文排列，取消桌面固定比例，图片不过度占据屏幕。无需滚动多个嵌套面板才能到达下一项。
- [x] 高度不足时压缩间距和各区最小高度，保留工具栏和标题，正文可滚动，标题不得遮挡末尾动作。
- [x] 浏览器在 683×384、1024×440 和手机竖屏打开有更新及异常参考的详情，滚动、编辑、定位原文和预览后核对可达性与输入保留。

对应本规格用户故事 61、62。

## Comments

- `codex-oe19`（`9c0cd64b3`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 storyboardResponsive、chapterObjectDescription。
