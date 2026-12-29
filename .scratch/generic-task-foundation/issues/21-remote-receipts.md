# 21: 远端回执与未知保护

**What to build:** 远端工作在回执未知时可以保留原请求依据，调用者知道能否查回，不会因缺少某项能力再次提交。（S02g.1 用户故事 38、41、42、58）

**Blocked by:** 12

**Status:** ready-for-agent

**验收边界**　在 12 的可选能力上给定远端事实，仅用确定性接收方记录动作。无远端服务、真实媒体或文件下载。

**规格对照**　F-01、F-02

- [x] 分开声明提交、原请求查回、轮询、取消和下载。每个动作仅在相应能力与必要条件齐备时可用，不能由支持提交推导出其他能力。
- [x] 对照已受理、等待、已取得结果和明确失败。已受理只保留相应引用和可继续的动作，不误报下载、交付或业务完成。
- [x] 回执未知时保留原请求依据，支持查回时仅对原请求核实。无论可否查回，均无新提交、替代生成或虚构成功。
- [x] 不支持查询、取消或下载时给出可辨原因。禁止动作的接收次数为零，已有回执不被改写。

## Comments

- F-01、F-02 已在 `app.core.contracts.task_operations.remote.RemoteReceipt.invoke` 验证。可信调用方给出当前事实和逐次授权。仅明确未发可提交，未知只能按原请求查回，受理或等待按远端号轮询或取消，有结果按结果引用下载。失败无动作，不据此推断业务交付。
- `backend/tests/task_operations/test_remote.py` 先复现缺入口、缺远端引用和异常事实未拒绝，再核对接收方，16 例通过。同步 8bf9e0992 后从 backend 运行 `.venv/bin/python -m pytest --noconftest -q tests/task_operations tests/architecture/test_execution_boundaries.py::test_application_execution_boundaries tests/architecture/test_task_independence.py`，158 例通过。
- 本票未接入业务运行路径。真实回执持久化、跨轮占位和失权复核待迁移时验证，S10b 的未知保护待联合复验。类型检查和全量测试留集成版。
- 本票模块 Pylint 10/10，backend 下 uv run pylint app 10/10。全量静态检查启动于同步前，最终同版检查以集成版为准。
