# 08: 异名单成员成组与独立

**What to build:** 让不同场次的异名单成员直接确认同一身份，也能把误归组的成员独立出来。

**Blocked by:** 03

**Status:** ready-for-agent

Resolution: completed

- [x] 同类、不同场的可用单成员可以成为目标，排在已确认组后、冲突项前。两个均未采用的成员可共同确认，以目标称呼命名。
- [x] 选择「独立为新分组」默认使用成员本场称呼，保留原组其他成员关系。不能产生空组或将同场冲突成员合为一人。
- [x] 浏览器把「林医生」归入「林渡」，再独立并重开。核对归属和称呼、参考、采用意愿分别保留，不要求先采用目标成员。

对应本规格用户故事 20、21。

## Comments

- `codex-membership08`（`8f544ac2b`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardLink。
