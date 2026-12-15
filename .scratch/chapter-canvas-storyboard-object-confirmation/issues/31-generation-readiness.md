# 31: 生成条件与规划边界

**What to build:** 区分有效对象、空结果、失败和跳过，分镜阶段不调用视频。

**Blocked by:** 01

**Status:** ready-for-agent

Resolution: completed

- [x] 有有效已确认对象时只按已确认依据生成，其他候选或重提失败不单独阻塞。仍须检查失效参考，不能静默换图。
- [x] 只有待确认对象时要求确认或明确跳过。提取成功无对象或已跳过可生成，首次提取失败且无可用依据时要求重试或跳过。
- [x] 真实浏览器经实际 Worker 逐场和批量生成，核对目标视频模型能力可用于分镜规划，在外部视频边界确认分镜阶段没有视频请求。

对应本规格用户故事 43、80、81。

## Comments

- `9a77df46e` 已合入 `codex-object-delivery`。storyboardConfirmationPlanning、chapterReextract、storyboardAvailability 验证生成条件与规划，逐场和批量外部视频调用均为零。
