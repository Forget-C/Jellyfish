# 28: 正式保存冲突与重试

**What to build:** 正式保存发生冲突时保留编辑并引导修正，回执丢失时可核实原提交结果。

**Blocked by:** 18、20

**Status:** ready-for-agent

Resolution: completed

- [x] 混合提交包括实际归属调整、依赖参考、更新决定与选中候选。任一修订、批次或主图冲突整批拒绝，不撤回此前独立暂存。
- [x] 浏览器在提交前变更一项参考，核对错误定位、其余输入及修复后重新提交。仅保存修改不误用筛选外勾选。
- [x] 同一公开接口配隔离 MySQL 验证并发改稿、资源删除与正式提交交错，重读确认不会部分采用或泄露中间身份。
- [x] 模拟正式提交成功后回执丢失，按原修订及原决定核实结果。重复请求只生效一次，不重复改变成员、成果和等待授权，其他修改不得被误判为原提交。

对应本规格用户故事 53、54、78、79。

## Comments

- `codex-membership28`（`60384e8d0`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardSplit、storyboardResourceCreate、storyboardReferenceRepair、隔离 MySQL 回执重放。
