# 06: 单成员直达及异名展示

**What to build:** 只有一个成员时直接查看详情，仍可区分统一名称与本场称呼。

**Blocked by:** 01

**Status:** ready-for-agent

Resolution: completed

- [x] 同名单成员只显示一个含成员图、名称、类型和场次的节点。保留适用的移动、改名、合并及详情采用操作。
- [x] 分组叫「林舟」、唯一成员叫「林医生」时保留类型图标父级和真实缩略图子级。父子均直达详情，标题不提供空概览链接。
- [x] 按实际成员数判断，同场多人或筛选仅命中一人不能触发简化。重名组显示首见场次，未确认的单个成员可独立核对或移动。
- [x] 浏览器分别打开同名、异名、无图和待核对的单成员组，核实普通独立成员无需额外确认，也能改名或选择采用。

对应本规格用户故事 4、5、9、10。

## Comments

- `codex-membership06`（`a4862df6e`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink、storyboardPartial、storyboardIndependent、storyboardSplit。
