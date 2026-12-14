# 05: 批量参考范围与确认

**What to build:** 从已确认的多成员分组统一选用、复用或清除参考，确认前能核实实际作用范围。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 无可复用参考时直达项目参考选择。单成员或待确认组保留单独配置，确认归属后才允许批量处理。
- [x] 面向完整分组含筛选外成员，独立于采用及生成勾选。默认仅补空缺，全员已配置时默认指定且空选，允许明确选择全部或指定场次。
- [x] 排除只读候选和同场冲突，跳过相同有效参考。列明新增、替换、无需修改、暂不可处理或清除数量，明细可查场次与原因。
- [x] 浏览器验证补空缺、明确覆盖及指定清除。清除使用危险操作样式，弹窗只确认一次，正式修改的成果影响留至保存时核对，项目资源保留。

对应本规格用户故事 43、44、45、48。

## Comments

- `codex-membership05`（`591b78e1e`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardReferenceBatch、storyboardIdentity。
