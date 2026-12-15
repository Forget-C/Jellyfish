# 04: 纯说明章节

**What to build:** 允许零场保存、恢复和手动补场，有效场次出现前禁止进入配置。

**Blocked by:** 02

**Status:** ready-for-agent

Resolution: completed

- [x] 纯设定或场记可返回零场次和有效说明，显示未识别到可拍摄内容，不能虚构场次满足数量要求。
- [x] 允许保存并恢复零场次结果，未添加有效场次时不可进入配置。
- [x] 浏览器重开后手动补场或调整原文，核实有效划分可以继续，空结果与任务失败可区分。

对应本规格用户故事 13。

## Comments

- 53d9d05f2 已合入 codex-semantic-organization。纯说明保存、重开与补场后进入配置验证通过。
