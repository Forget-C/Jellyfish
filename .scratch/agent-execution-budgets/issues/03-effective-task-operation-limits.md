# 03: 核对两层实际可用额度

**What to build:** 创作者能够核对受理时生效的任务执行预算和智能操作总预算，分清账面余量、在途占用和真正可用的资源。（S02c 用户故事 24、25、26、27、28、33、35、37、38、84、86、93）

**跨阶段前置**　S02b 共享执行与恢复。实施前核实受理限额、两层计量及在途预留的既有证据。下方只列 S02c 内部直接依赖。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　复用独立开发验证入口。适用规则先用无模型样本核对，再经原文分析公开接口、隔离库、实际 Worker 和本地受控提供方验证。按回执、工具反馈、业务重读和实收判定，不依赖 Trace。

- [x] 先用无模型案例逐一核对两层请求、工具、修正、秒数和累计输入输出的边界，再用受控短章分别令任务和操作先触限。每一维度覆盖差一单位、刚好够用、已耗尽。
- [x] 受理依据包含目标归属、范围、影响产出的模型依据、交互能力和限额。默认值变化后原任务仍遵守原约束，后续外发前复核模型、工具能力与授权。不得静默换模或转入纯文本兼容分支。
- [x] 从提供方实收、工具反馈及回执核对模型首次与接续决策可见的限制、累计消耗及余量。单响应多工具分别计量，一轮修正内多次查证不重开修正轮，分批共用累计限制。
- [x] 预留、实耗、释放和未知分列。暂时占满先核实，可信结果只结算一次，不重复相加两层用量。不同资源不能抵扣，估算、模拟、实报和缺失值分别标注。

## 复跑证据

基于 e7117e697，V1 36 例、V2 23 例通过（含单跑的模型复核例）。同步 b6693c7f6 后复验模拟结算通过。在无 .env 的 backend 工作树运行。沿用 S02b 的快照、外发复核、共享锁下预留和回执结算。仅使用合成输入、隔离 SQLite、本地回环提供方与实际 Worker。未接入真实提供方，未核算费用。

```sh
python -m pytest --noconftest -q tests/agent_validation/test_capacity.py
python -m pytest --noconftest -q tests/agent_validation/test_budget.py tests/agent_validation/test_retry.py tests/agent_validation/test_dispatch.py::test_unknown tests/agent_validation/test_correction_stop.py::test_two_checks_in_one_correction tests/agent_validation/test_correction_stop.py::test_no_correction_budget tests/agent_validation/test_batches.py::test_long_source_resume
```

- V1 每层六项分别按已用 2、预留 1、需要 2，核对上限 4、5、3 时可用 1、2、0。差一单位但可核实占用时先核实。各项单独比较。
- V2 短章逐层收紧，沿用第 01 票默认值。任务请求上限输入 99 仍以 3 为限。改默认模型与参数后首轮仍使用 gpt-4o 和温度 0.3，首轮中撤销工具结果能力则终止，未再外发或采用。一次提交、同响应两项查证、一次编辑共耗 3 请求、4 工具、1 修正。另验长章接续累计。
- 回执保留 used 含占用口径。settled 为已结算，balance 为扣除结算后的余额，remaining 再扣 reserved。unknown 标明占用中尚未核实的部分，released 仅记录已释放量。decision 说明再用一个单位的条件。两层不可相加。
- 回环模拟每次输入 240、输出 75，操作输出上限 150，首轮与接续实收可用输出 150、75。两层各结算输入 480、输出 150，释放输出 75。缺失用量时阶段实报为 null，estimated 字段列本地估算。中断未获回执时保留两侧占用。503 后占满时提示核实，未再外发。MySQL 竞争另见后续专项。
