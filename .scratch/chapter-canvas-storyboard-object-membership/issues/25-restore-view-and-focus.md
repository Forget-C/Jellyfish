# 25: 浏览位置与焦点恢复

**What to build:** 同一浏览器重开草稿时恢复概览或具体详情、展开状态和阅读位置。

**Blocked by:** 11、23

**Status:** ready-for-agent

Resolution: completed

- [x] 按项目、章节和草稿分别保留搜索、筛选、展开组、当前成员、视图及左右滚动位置。指定对象入口优先，浏览记录不跨设备覆盖。
- [x] 从卡片进入再返回恢复滚动位置和原卡焦点。从左侧直达详情后返回对应卡片，图片预览关闭仅恢复触发焦点。
- [x] 成员移组时跟随原成员，消失时依次定位原组邻近成员、相邻组或筛选空态。新批次同名不等于原对象。
- [x] 浏览器滚动至后段、进入详情并重开，再切换其他草稿、返回本场和从指定对象进入，核对各处选择、位置和焦点独立。

对应本规格用户故事 32、74、75。

## Comments

- `codex-membership25`（`f54d9be4f`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial、storyboardLink。
