# 22: 放弃与移除不复现

**What to build:** 从详情明确放弃候选或移除已采用对象，刷新后不再看到同一批次中已处理的对象。

**Blocked by:** 10、14、19

**Status:** ready-for-agent

Resolution: completed

- [x] 放弃只清理指定候选及暂存。移除仅撤下本场正式对象、关联和对应的本轮更新。拒绝新文字但保留成员可选择保留当前。
- [x] 一次确认列明对象、场次、丢弃输入、更新及实际生成影响，取消无损，确认立即生效。牵涉未保存的跨组调整时先处理相关调整，不丢弃其他修改。
- [x] 浏览器刷新与重开，其他候选和项目资源保留，空组消失并就近定位。最后一个对象移除不自动跳过，可继续添加或提取。
- [x] 通过公开接口配隔离 MySQL 交错暂存、放弃、移除和回执丢失重试，旧批次不复现，不误清其他候选或重复影响成果。

对应本规格用户故事 68、69、70、75、79。

## Comments

- `codex-membership22`（`2e3e36fe6`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 chapterObjectDescription、storyboardPartial、隔离 MySQL 移除重放。
