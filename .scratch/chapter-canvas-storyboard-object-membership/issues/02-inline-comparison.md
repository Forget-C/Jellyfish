# 02: 同名归属就地比对

**What to build:** 打开尚未确认的同名组就能对照各场对象，选择确认同一对象或分别保留。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 同类型、规范化名称相同的待核对成员共用比对网格。只标必要的「待核对」，已确认关系不因同名、同图或同一项目资源而合并。
- [x] 默认选择无冲突成员，支持部分确认及分别保留。同场有两个「医生」时不替用户选人，提示同一场次只能选择一个对象。
- [x] 比对时显示已选对象数，隐藏采用勾选并暂禁顶栏正式提交。确认后进入相应概览或详情，未处理成员可继续核对，不强制配置参考。
- [x] 浏览器确认部分成员后重开，检查故事身份、场次和待核对范围。任意成员均可先采用，主动取消的采用选择及生成勾选保留。

对应本规格用户故事 2、3、13、14、15、57。

## Comments

- `codex-membership02`（`177e48d47`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardPartial、storyboardDuplicate、storyboardIdentity、storyboardIndependent。
