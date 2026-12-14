# 07: 比对中查阅详情

**What to build:** 在同名比对中逐一查看详情与原文，回到原来的比对范围继续判断。

**Blocked by:** 01、02

**Status:** ready-for-agent

Resolution: completed

- [x] 只选部分成员后，打开成员详情、原文或图片再返回，保留本次管理中仍有效的比对选择、滚动位置和成员焦点。
- [x] 比对勾选、候选采用和参考配置分别表达各自范围，临时选择不写入采用意愿，查看详情不解除比对期间的正式提交保护。
- [x] 浏览器从两种详情入口往返后确认所选子集，重开验证归属生效，未提交的临时比对选择不作为业务决定恢复。

对应本规格用户故事 16、30。

## Comments

- `codex-membership07`（`908d3c8b1`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial、storyboardSingleIdentity。
