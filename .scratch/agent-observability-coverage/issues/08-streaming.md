# 08: 同步与流式轮次

**What to build:** 从直接试模和流式对话识别首段、结束与中断，保持原消费方式。（S01b 用户故事 10、30、31、46、48）

**Blocked by:** 03

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 从原有试模和同步、流式对话入口核对消息对应的真实调用和终态。轮次内直接完成时不创建后台任务或虚构 Worker。
- [x] 分别对照文本首段、工具调用增量、正常结束、超时、主动取消与连接中断，只采用已有回调可核实的时点。
- [x] 按客户端实际收到的有序内容及业务轮次重读验证流未被提前消费、重复拼接或改变。不得逐 Token 建记录或用非流式总耗时推测首段耗时。
- [x] 用模拟多模态输入核对允许字段和受限内容。故障后下一轮可正常开始，追踪归属不串轮。

## Comments

从 0a369fd3f 核对 03 后实施，3049c9873 同步集成 6aa07f826 得 17574cde2。在 backend 清空继承环境，工作树 PYTHONPATH，Python 3.12，临时 SQLite、合成材料、回环 HTTP 与原生内存导出。未连接真实服务、独立接收端或 Phoenix 界面。

- 两协议先收到正确首段及后续增量但缺失 LLM。按原生成器逐次拉取，交还消费者前恢复上下文，首段后才放行后续响应。仅记录首次文本、首次工具增量相对首次拉取的耗时，取适配器实际结束原因。模拟媒体在提供方实收，导出只保留角色，受限标记未出现。
- 超时后下一次请求成功但原记录无中断分类，补齐可核实的 HTTP 超时、主动关闭及无终态断流。各样本后续请求均正常结束且归属独立。通用读取错误只标中断，不能推断远端原因。
- 试模与同步、流式对话按公开回执终态和快照核对，各实收一次，无任务消息或虚构 Worker。原模型记录缺轮次，补入系统生成的试模 ID 或 UUID 形式的对话 ID，其他文本省略。同步 Agent 消费流曾将一次实收记作两次调用，复用当前原生回调后仅对应一条。非流式没有首段耗时。
- 在 backend 运行 `python -m pytest -q tests/stream_tracing.py tests/services/generation/runtime/test_text_chat_streaming.py tests/test_lab_chat_api.py`，41 项通过。同步后 `python -m pytest -q -x tests/stream_tracing.py tests/model_tracing.py tests/test_lab_stream_execution.py tests/architecture/test_execution_boundaries.py` 通过 48 项后发现调用点清单未更新。复核原有发送点移至 _stream、观测回调沿用原生成器，登记后单跑架构文件 80 项通过。补任务消息检查和不透明请求 ID 后单跑 `tests/stream_tracing.py -k lab_turn` 四项通过。变更模块定向 pylint 仅余既有 app/observability.py:110 R0911，测试文件复查 10/10。全量由集成统一执行。
