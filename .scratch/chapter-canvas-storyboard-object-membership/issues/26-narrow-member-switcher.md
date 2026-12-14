# 26: 窄屏切换与跨宽度编辑

**What to build:** 窄屏通过「切换对象」浏览完整分组树，调整窗口大小时继续当前编辑。

**Blocked by:** 06、12、15

**Status:** ready-for-agent

Resolution: completed

- [x] 低于 768px 的切换面板提供搜索、筛选、展开与选择成员。点击组或成员后关闭并进入相应视图，取消回焦触发按钮。
- [x] 移动、命名、合并和拆分从相应概览或详情菜单发起，不在导航面板叠加操作面板。键盘与触屏均可到达，关闭只退出最上层浮层。
- [x] 详情空间不足时改为单列，标题固定，独立滚动。浏览器跨 767px 和 768px 往返，保留当前对象、输入、勾选、待保存调整和焦点，不触发保存。

对应本规格用户故事 71、72、73。

## Comments

- `codex-membership26`（`ce4111dca`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial 窄屏切换与焦点。
