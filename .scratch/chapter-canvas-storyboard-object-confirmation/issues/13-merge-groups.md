# 13: 合并分组与冲突处理

**What to build:** 集中处理同名形象，默认独立，避免重复和部分写入。

**Blocked by:** 11

**Status:** ready-for-agent

Resolution: completed

- [x] 合并同类分组时集中列出同名形象，默认独立保留，允许明确复用。潜在同场同身份同形象重复必须先解决。
- [x] 保留成员原有名称、确认、参考和场次差异。涉及形象调整的变更一起核对、保存或放弃，取消不改原组。
- [x] 真实浏览器分别验证独立保留、明确复用和冲突返回。通过公开接口配隔离 MySQL 注入并发修改，重读后要么完整合并，要么保持原关系。

对应本规格用户故事 46、49、57、70。

## Comments

- `0715bb58c` 已合入 `codex-object-delivery`。storyboardSplit、storyboardMerge、隔离 MySQL 合并竞争与重放、类型检查和 Pylint 通过。
