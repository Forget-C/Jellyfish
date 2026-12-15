# 01: 手动标记非叙事说明

**What to build:** 选段标记、分类、折叠、定位，重开保留并计入覆盖。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 选中原文可标记制作说明、背景设定、拍摄要求、连续性说明、跨集说明、待定事项或其他说明，分类不明可直接保存，无须填标题。
- [x] 场次列表下方默认折叠说明，显示数量和待核对标记。原文用文字或图标配合边界和颜色区分归属，支持双向定位。
- [x] 浏览器从章节画布标记章末说明并重开，核对范围并集仅计一次、真正遗漏仍提示，说明不占场号。

对应本规格用户故事 1、9、10、14、64、65、66。

## Comments

- 483b3b20a 已合入 codex-semantic-organization。storyboardManualNotes 覆盖范围并集、遗漏、定位与重开。ef9fe75ce 修复复杂条件，集成类型检查和 Pylint 通过。
