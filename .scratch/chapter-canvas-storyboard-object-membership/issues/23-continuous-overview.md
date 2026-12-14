# 23: 连续滚动概览与快捷操作

**What to build:** 精简分组概览卡片，支持连续滚动、快速查看原文和配置参考，正文直达详情。

**Blocked by:** 07、12、16、22

**Status:** ready-for-agent

Resolution: completed

- [x] 概览与详情统一外框、标题高度、内边距和起始位置。标题左侧显示分组摘要，右侧提供适用操作。空态、图片变化和长文案不推动框架。
- [x] 按成员区实际宽度分为小于 600px 一列、600～959px 两列、960px 起三列，间距 12px。全场连续滚动，不新增分页，本场分页保留。
- [x] 卡片保留场次、采用状态及勾选、图片、称呼、摘要、原文与快捷参考操作。前往本场、放弃和移除在详情更多菜单，跳转前保护编辑。
- [x] 浏览器逐一操作正文、预览、原文、采用和参考，互不误触。无常驻浏览选中边框，边缘焦点轮廓完整，滚动至最后一张仍可操作。

对应本规格用户故事 29、30、31、32、37。

## Comments

- `codex-membership23`（`eee607eda`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial、storyboardSplit、storyboardReferenceBatch。
