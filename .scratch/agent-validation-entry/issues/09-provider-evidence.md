# 09: 识别提供方故障与证据缺口

**What to build:** 开发者能区分请求没有发出、受控提供方未正常交付、业务拒绝和证据缺失，避免因为任务碰巧失败就把样本判为通过。（S02a 用户故事 23、24、26、27、33、34、35、36、37、38）

**Blocked by:** 05、06

**Status:** ready-for-agent

- [x] 通过 06 的实际任务入口，结合 05 的完整性对照，分别核对未发出请求、受控提供方故障、响应不完整、正常返回后被业务拒绝的情形。区分已证实未发送和缺失实收记录。
- [x] 用本次请求、响应、结束信息和公开回执解释判断。没有可复核候选时不报告虚构的结构或关系错误，不以提供方计划返回的内容代替实际响应。
- [x] 覆盖回执缺失、回执与任务对应错误、预期与实收不符、任务未完成和章节无法读取。证据不匹配时不归入同一响应复核，明确失败或未验证及其影响。
- [x] 报告区分校验未通过、因前提不满足未进入、证据不足和未选择。明确预期拒绝与实际失败是否相符，不能因一个反例符合预期而掩盖其他失败。
- [x] 仅保留可核实的次数、耗时及用量，模拟值明确标记。证据异常不触发验证入口自行补发或改写业务结果，不调整业务重试、预算或恢复逻辑。

## Comments

- backend 下运行 `python -m pytest --noconftest -qs tests/agent_validation/test_faults.py tests/agent_validation/test_controlled.py`，13 passed。启动 Worker 前取消零请求，HTTP 400 对应 submission_failed，length 截断和 stop 空分类均为 directing_output_invalid，各一次实收，章节与历史不变。7 个合成证据异常均阻止复核。
- 合并 07、08 后同命令追加 tests/agent_validation/test_rejection.py，15 passed。单独运行 test_controlled_location.py，2 passed。
