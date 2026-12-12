# 08: AI 拍摄建议核对

**What to build:** 逐条核对出处和范围，支持委托、忽略及批量采用无冲突建议。

**Blocked by:** 07

**Status:** ready-for-agent

Resolution: completed

- [x] 分析全章后展示建议、出处和适用范围，生成建议不会修改原有拍摄解释。无可靠范围时需补充范围，不自动扩为全章。
- [x] 用户可逐条定位原文、采用、交由生成设计或忽略，也能一次采用无冲突建议。需核对范围或有冲突的建议不得被批量写入。
- [x] 保留本场排除和其他已确认决定。保存后仅相应场次采用新的解释，取消或分析失败时原有解释可继续使用。
- [x] 真实浏览器经实际 Worker 获取包含全章、局部和范围不明的建议，核对选择、重开及分镜请求中的适用内容，忽略项不传入。

对应本规格用户故事 31。

## Comments

- `codex-scfg-08` 已合入 `codex-chapter-canvas-storyboard-configuration`，验收修订 `fbcbb642`。storyboard-suggestions 经 Worker 验证不同范围的拍摄建议与核对。
