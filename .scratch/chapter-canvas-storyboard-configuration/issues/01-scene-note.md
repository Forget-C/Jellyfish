# 01: 本场补充独立保存

**What to build:** 原位保存或取消本场补充，参考失效也能保存解释，不改候选核对状态。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 在当前场次直接编辑本场补充，保存或取消均留在本场。输入中不提前撤下成果，取消恢复原文，保存后重开仍能读到新内容。
- [x] 只保存本场补充时，即使项目参考失效或有新候选待核对，也保留对象采用与核对状态、共享解释、目标视频模型及承接设置。
- [x] 有效内容改变前列出本场和受影响的后场。确认后只撤下失效结果及相关等待授权，不自动重跑。内容未变时保留成果和授权。
- [x] 真实浏览器在有待采用候选、参考已过期和有承接后场的草稿中分别保存并重读，验证失败时保留输入，可重试。

对应本规格用户故事 18、19、33。

## Comments

- `codex-scfg-01` 已合入 `codex-chapter-canvas-storyboard-configuration`，验收修订 `fbcbb642`。storyboard-impact 验证本场补充保存、取消、失效参考和断网重试。
