# 21: 重提换批与输入保护

**What to build:** 重提时保留可编辑的正式成员，换批后让用户核对与新结果冲突的输入。

**Blocked by:** 14、20

**Status:** ready-for-agent

Resolution: completed

- [x] 只有重提场次的旧候选及牵涉它们的归属调整只读。已采用对象仍可编辑文字、参考和归属，其他场次可正常工作。
- [x] 真实浏览器经实际 Worker 验证仅成功时换批，失败和取消恢复旧批次及有效暂存，已处理的候选不重新出现。
- [x] 无本地变化时刷新详情，有冲突时保留旧输入供查看、复制。原对象已替换时不按同名自动套用描述、参考或勾选。
- [x] 通过公开接口配隔离 MySQL 交错连续暂存与重提换批，旧响应不能覆盖新批次，重读草稿确认无关输入保留。

对应本规格用户故事 66、67、77。

## Comments

- `codex-membership21`（`62ad6ad43`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardReextract、chapterReextract、storyboardIndependent、隔离 MySQL 换批。
