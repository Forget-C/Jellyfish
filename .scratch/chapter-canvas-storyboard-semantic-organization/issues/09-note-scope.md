# 09: 指定拍摄解释适用范围

**What to build:** 原位编辑全章、选段或多场范围，支持逐场排除和重开。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

Resolution: completed

- [x] 原位编辑全章、原文选段或任意指定场次，支持搜索、全选、多选与逐场排除，允许多条范围重叠。
- [x] 只保存当前解释，手写解释直接生效，取消保留原值，不串改本场补充。
- [x] 以第 1、3、5 场和相交选段分别验证重开及真实生成输入，排除场次不收到该条解释。

对应本规格用户故事 17、68、69。

## Comments

- cf8dcb1ee 已合入 codex-semantic-organization。五场 Worker 输入、范围异常、取消和重开验证通过。
