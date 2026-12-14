# 16: 本场参考配置与同组复用

**What to build:** 在详情查看、选用、创建、更换和清除本场参考，也可快速复用其他成员的有效参考。

**Blocked by:** 01

**Status:** ready-for-agent

Resolution: completed

- [x] 宽时右侧参考区约 180～220px，空间不足改为单列。主图完整展示、可预览，无图保留占位和纯文字采用能力。
- [x] 本场与全场保留项目资源选择、同名辨认、资产库导入、创建、补图和失败重试。失效关联须核对、改选或明确清除。
- [x] 组内参考按项目资源去重，展示缩略图、资源名及使用场次，溢出以「+N」展开。无其他参考时收起，选用只影响当前成员。
- [x] 浏览器验证同一人物不同造型、同图不同人物、无图转有图及清除后重开。候选独立暂存，正式对象待保存，不改变归属或项目资源。

对应本规格用户故事 30、34、39、40、41、42。

## Comments

- `codex-membership16`（`4e9d18e1a`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink、storyboardResourceCreate、storyboardManual。
