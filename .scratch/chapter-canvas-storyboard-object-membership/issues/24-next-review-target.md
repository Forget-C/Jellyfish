# 24: 逐项定位待核对问题

**What to build:** 用「下一个待核对」依次处理组内与后续分组的问题，直接定位所需操作。

**Blocked by:** 07、20

**Status:** ready-for-agent

Resolution: completed

- [x] 身份问题打开分组比对，文字更新和参考异常定位到具体成员及对应详情区域。已确认组不会因为参考异常重新要求身份确认。
- [x] 优先处理组内剩余问题，再按当前列表顺序定位其他待核对组。完成一项后不自动跳转，待核对按组计数。
- [x] 浏览器验证当前组同时有文字和图片待办、筛选后仅剩一组及全部处理完的情形，按钮状态与实际可处理范围一致。

对应本规格用户故事 3、38、65。

## Comments

- `codex-membership24`（`a70d3d294`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 chapterObjectDescription、storyboardPartial。
