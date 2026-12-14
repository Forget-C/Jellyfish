# 22: 从分组核对到画布交付

**What to build:** 从整份草稿核对归属到正式交付，确认新工具栏和场内阅读不会改变既有创作成果。

**Blocked by:** 04、09、17、20

**Status:** ready-for-agent

Resolution: completed

- [x] 真实浏览器从章节「画布」进入「生成分镜」，经公开接口、隔离后端及实际 Worker 完成全场核对、查看已选、恢复、生成、交付和重开。仅替换模型、媒体与存储等外部依赖。
- [x] 确认筛选外成员和主动取消选择的处理范围，核对正式采用前后的实际分镜输入。快捷确认不单独触发正式采用，定位本场原文不改写章节文本。
- [x] 分别验证部分及全部场次的交付，重开画布核实完整章节原文、同组对象整合、本场称呼、描述、专用参考和镜头指向，未采用对象不混入。

对应本规格用户故事 11、20、53、64、65。

## Comments

- `codex-oe22`（`6cdece9a0`）已合入 `codex-object-experience`，集成验收修订 `b9a2eb636`。
- 相关验证覆盖 chapterDelivery、storyboardMixedDelivery、storyboardLink。
