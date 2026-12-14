# 06: 自适应参考图与空态选用

**What to build:** 扩大详情参考图，点击无图占位即可选用资源，切换前后保持布局稳定。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 常规桌面参考区域约占正文宽度 28%，控制在 200～280px。图片尽量接近正方形并按高度适配，保留完整人物和物件。
- [x] 无图占位与有图区域尺寸一致，点击或键盘激活「选用参考」进入现有选择器。下方保留创建项目资源、有效同组缩略图，不重复展示空态操作。
- [x] 浏览器验证取消选择、无图转有图、加载失败、更换及清除，纯文字采用仍可用。候选与正式对象沿用各自保存边界。

对应本规格用户故事 34、35。

## Comments

- `codex-oe06`（`2e1f27c2a`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 storyboardIndependent、storyboardManual。
