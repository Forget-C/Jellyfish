# 01: 成员直达详情

**What to build:** 从全场列表或概览卡片直接打开该成员的本场详情，在同一抽屉中完成浏览、预览和返回。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 从章节「画布」进入分镜配置，未勾选生成场次仍可打开当前草稿全部分组。返回后恢复本场位置和入口焦点，不混入其他草稿。
- [x] 点击组名查看概览，箭头只展开或折叠，允许多组展开。点击成员或卡片正文进入同一详情，折叠父级不退出，子级高亮强于父级。
- [x] 标题显示分组名和场次信息。点击多成员组名返回对应概览并聚焦该卡片。顶层返回仍回到分镜配置，无额外返回栏。
- [x] 真实浏览器分别点击正文、图片和复选框，验证预览关闭后焦点归位，预览和勾选都不会误切详情。

对应本规格用户故事 1、6、7、8、31、32。

## Comments

- `codex-membership01`（`dc66dc69e`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial、chapterObjectDescription、storyboardMixedDelivery。
