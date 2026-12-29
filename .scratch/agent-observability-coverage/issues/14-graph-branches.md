# 14: 确定性流程分支与汇合

**What to build:** 在真实 LangGraph 上辨认可复用成果、局部等待和独立分支推进。（S01b 用户故事 16、21、56、57、60）

**Blocked by:** 01

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 复用 S02f.1 公共装配和执行入口运行真实 LangGraph 及确定性步骤，观察分支、乱序完成、汇合及已有成果直接满足依赖。
- [x] 制造一个局部依赖失效的对照，能分辨哪部分等待、另一部分是否实际推进。复用或阻塞的步骤不产生虚构执行。
- [x] 按实际输出和接收动作核对运行结果不变。保留无模型、无业务库和无 Worker 范围，无新流程引擎或观测进度表。

## Comments

在 f3c8e7ed9 上复用 S02f.1 的 assemble、carriers.execute 和固定来源样本。独立验收见 [workflow_tracing.py](../../../backend/tests/workflow_tracing.py)。清空继承环境，使用本票 backend 与共享 Python 3.12。无模型、业务库、Worker 或 Phoenix 界面。

- 首次失败于缺少流程观测入口。启用 LangChain 原生回调后，两分支执行区间重叠，接收方先收到尾段、后收到首段，汇合节点在二者结束后启动。首段依赖直接选中已有来源，未发起来源生产动作。
- 撤下来源后，首段等待、尾段仍收到一次。初次导出在等待节点也附带零收件数字段，改为普通接收动作实际返回才记录。开关两组的完整流程返回与实际收件序列分别一致。节点名限显式许可，依赖只取每节点前 32 个状态，不含正文、等待原因及合成私有标记。
- 在 backend 执行 `python -m pytest -q tests/workflow_tracing.py tests/standard_workflows/test_joins.py tests/standard_workflows/test_requirements.py tests/api_tracing.py`，37 项通过。对三个变更的 app 模块执行 pylint，10.00/10。仅覆盖同步基础图，后续业务宿主接入需另验。
