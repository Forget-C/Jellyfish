# 03: 正式修改与成果保护

**What to build:** 安全修改自动保存，有影响的修改合并核对本场、承接后场和等待授权，改回原值无损。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 修改已确认对象时，无已有成果或等待授权受影响则自动保存。否则保留连续输入，按相对原值的最终差异统一列出本场和受影响的承接后场。
- [x] 相互依赖的描述、归属和参考修改一同保存或放弃。取消核对可继续编辑，改回原值不要求保存，已独立保存的内容保留。
- [x] 确认保存只撤下实际失效的成果和对应等待授权，不自动重跑。单独确认或删除不夹带未提交的修改。
- [x] 真实浏览器重开核对场次成果与授权。通过公开接口配隔离 MySQL 交错保存和前场完成、等待启动，核实最终依据与实际影响一致。

对应本规格用户故事 67、68、69、70。

## Comments

- `50a5b67ec` 已合入 `codex-object-delivery`。storyboardFormal、chapterCandidates、storyboardSingleConfirmation、隔离 MySQL waiting_authorization、类型检查和 Pylint 通过。
