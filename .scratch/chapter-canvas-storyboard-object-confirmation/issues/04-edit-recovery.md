# 04: 离开、重试与接管

**What to build:** 离开处理未保存输入，接管后允许复制，重新取得编辑权先重读。

**Blocked by:** 02、03

**Status:** ready-for-agent

Resolution: completed

- [x] 顶栏有待保存正式修改时优先提供「保存修改」「保存中」「重试保存」，处理后恢复原操作。切组或筛选保留输入。
- [x] 离开前等待自动保存，失败可重试或放弃。正式修改可保存、放弃或继续编辑，放弃不会回滚已成功的独立修改。
- [x] 真实浏览器双窗口接管后旧窗口停写，仍可核对和复制输入。重新取得编辑权先读最新内容，不自动回放旧修改。
- [x] 通过公开接口配隔离 MySQL 让旧窗口请求迟到，重读验证新窗口决定未被覆盖。

对应本规格用户故事 71、72。

## Comments

- `fe10098f5` 已合入 `codex-object-delivery`。storyboardFormal、storyboardSingleConfirmation 和隔离 MySQL 跨窗口修订及提取用例通过，类型检查通过。
