# 18: 归属与依赖参考一并保存

**What to build:** 移动成员后可以立即使用新组参考，依赖未保存归属的修改一起保存或放弃。

**Blocked by:** 10、16

**Status:** ready-for-agent

Resolution: completed

- [x] 同批配置中，无关的候选选择继续独立暂存，依赖尚未保存归属的候选修改、命名和参考不提前生效。
- [x] 浏览器从新组复用参考，再移动成员或撤销本次未保存修改。保存后重开保留最终关系及指定造型，放弃后只保留已成功的独立暂存。
- [x] 完全恢复原始归属时仍正确识别剩余真实的参考变化，不因中途经过某组而改变其成员。
- [x] 通过公开接口配隔离 MySQL 对关系、命名与参考并发修改，验证整组拒绝或共同保存，其他设备不能恢复出一半关系。

对应本规格用户故事 27、28、59、78。

## Comments

- `codex-membership18`（`183d91764`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardSplit、storyboardLink、隔离 MySQL 关系与主图竞争。
