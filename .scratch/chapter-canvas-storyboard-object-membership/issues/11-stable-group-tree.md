# 11: 分组排序与结构稳定

**What to build:** 让创作者按稳定顺序逐组处理，成员增减和筛选时仍能辨认原组。

**Blocked by:** 06、08、10

**Status:** ready-for-agent

Resolution: completed

- [x] 初入按待核对优先，再按人物、场所、道具和首见场次排列。组内按场次顺序。核对、配置、改名和采用不触发本轮重排。
- [x] 拆出组紧随原组，多变一本轮暂留父子结构，重开再按名称判断。单变多立即展开，原成员详情和输入保留。
- [x] 搜索成员或组名时展示命中的完整组，重名以首见场次区分。当前组核对完成后暂时原位保留。
- [x] 浏览器在多组展开、筛选和滚动中执行移动、拆分及改名，检查当前对象、邻组位置、场次数及重开顺序。

对应本规格用户故事 11、12、26、75。

## Comments

- `codex-membership11`（`0e1dc0f5e`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink、storyboardSplit。
