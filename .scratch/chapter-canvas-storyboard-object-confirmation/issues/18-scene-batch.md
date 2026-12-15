# 18: 本场临时批量确认

**What to build:** 限当前场次跨页确认，暂停编辑，失败保留选择，退出即清除。

**Blocked by:** 01

**Status:** ready-for-agent

Resolution: completed

- [x] 本场工具区进入「批量确认」，只预选当前场次查询命中的可确认项，无筛选时覆盖本场全部可确认项。翻页和改变查询保留选择。
- [x] 普通模式没有常驻勾选框。批量期间可浏览、预览及查看原文，暂停编辑、删除、分组和配图。选择为空不可提交。
- [x] 取消不写入，失败保留选择并可重试，成功只确认所选成员。退出恢复原浏览位置，选择不持久化、不触发离开保护。
- [x] 真实浏览器跨页选择再切换入口和重开，核对其他场次、生成勾选和全场选择不受影响。

对应本规格用户故事 24、25、26、29、31、34、35。

## Comments

- `1010f7c2b` 已合入 `codex-object-delivery`。chapterCandidates、chapterObjectFilters、chapterObjectBatch 及类型检查通过。窄屏 Escape 回焦由 21 复验。
