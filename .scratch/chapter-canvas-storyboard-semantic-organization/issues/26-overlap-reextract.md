# 26: 重提原文范围变化匹配

**What to build:** 唯一重叠时沿用原成员，手动对象可补出处，差异进入更新核对。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 优先核对稳定关系、同场同类型同形象和原文依据，选段高度重叠且唯一时沿用已有成员，仅出处变化无需再确认。
- [x] 手动对象可补可靠出处，保留手动来源、名称、描述、图片和归属。实质差异给出更新候选，失败或取消不丢旧批次。
- [x] 以林渡 178–198 变为 178–216、工程师 220–244 变为 216–245 验证不重复新增。另测同名多人和同段多形象不可误匹配。

对应本规格用户故事 33、36、94。

## Comments

- 9ac2f2c41 已合入 codex-semantic-organization。storyboardOverlap、storyboardReextract、storyboardMirror 通过，覆盖双向唯一对应、手动来源及重提保护。
