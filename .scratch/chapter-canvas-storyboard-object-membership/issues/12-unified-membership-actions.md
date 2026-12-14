# 12: 本场归属与旧入口退役

**What to build:** 在本场和全场使用一致的分组归属操作，撤下已被替代的关联入口。

**Blocked by:** 02、08、10

**Status:** ready-for-agent

Resolution: completed

- [x] 本场详情展示所属分组并可直接移动，操作后留在本场。独立候选归属暂存，正式成员按本场已有保存规则生效。保留同组信息与单对象采用。
- [x] 全场由分组和详情标题表达归属，移除链条图标、关联面板、故事身份下拉框和跨组勾选的身份操作。单人移动及整组合并拆分均有替代入口。
- [x] 生成进度等既有按场编辑入口同步必要术语和归属规则，原批量提交方式不变。手动添加、重新提取仍从本场发起。
- [x] 浏览器在两个入口间往返，核对归属一致、同场冲突不能绕过、未选成员不被采用以及旧入口不再可访问。

对应本规格用户故事 2、36、37。

## Comments

- `codex-membership12`（`4dcaec0c8`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardIdentity、storyboardManual、chapterCandidates。
