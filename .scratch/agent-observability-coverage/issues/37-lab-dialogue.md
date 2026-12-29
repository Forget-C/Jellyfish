# 37: 实验室对话与后台衔接

**What to build:** 查明压缩、裁剪、远端续接、断线恢复和工具转后台的归属。（S01b 用户故事 28、30、34、41、46）

**Blocked by:** 05、08、09

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 从原实验室轮次走多模态对话和嵌套工具，区分压缩、输入裁剪、工具摘要与远端续接。对照受控实收核实下一次请求实际可见内容。
- [x] 观察一次断线接续和一次工具受理后台任务，区分主回复结束与后台执行。查回原轮次不制造重复请求或重复归集。
- [x] 按现有消息和任务分别重读实际结果。普通交互保持原宿主，模拟多模态材料不随观测外传，缺失的远端上下文不还原。

## Comments

基于 308d718f9，复用 05 的恢复边界、08 和 09 的模型与工具观测、11 的后台精简联验。采用共享 Python 3.12、无业务 .env 的独立 backend、临时 SQLite、合成文本与内存色块、回环提供方。图片使用原生内存导出，独立 API 与 Worker 使用回环 OTLP 接收端。未查看 Phoenix 界面。

- 手动压缩实收成功但缺少用途，自动摘要与主答复也曾无法区分。8cdbfadd2 将手动压缩关联到业务选取的首个被压缩轮次，自动摘要只在当前轮次内标明用途。下一请求分别收到摘要和仍有效的近期内容，未重发早期材料。手动压缩后原消息可重读。
- 嵌套精简、回读与图片解读最初缺少工具名。补入白名单后，按调用号核对原始长度、工具反馈长度与发出长度。实收先有摘要引用，再有三段进一步缩短的回读页和下一偏移。长度只辅助定位，不作逐字一致证明。模拟图片只有解读请求实收，主答复实际收到工具文字，原任务卡之外没有新增任务。导出不含图片数据标头、PNG 前缀或文件编号。
- Responses 使用合成续接标识，实收有系统消息及本次输入。按实收核对角色顺序，只导出续接标志，不导出不透明标识，不推断提供方保存的历史。断开事件流再按游标接续、同号重送并重读快照后，原轮次只有一次模型实收和一次模型记录。
- 后台精简复验主回复结束时任务卡仍排队，再启动实际 Worker。任务卡与任务结果重读成功，Worker 模型位于提交工具引出的任务链路，不重复归入主轮次。未扩展到真实媒体和外部存储。

a4f5ad10c 同步 80c75dbf4 后在 backend 执行 `python -m pytest -q tests/lab_tracing.py tests/delegation_background.py tests/model_tracing.py tests/tool_tracing.py tests/stream_tracing.py tests/test_lab_chat_compaction_api.py tests/test_lab_chat_budget_api.py`，37 项通过，1 项发现已保留正文的普通工具消息多出字符数字段。限制为仅在正文省略时附长度后，`python -m pytest -q tests/lab_tracing.py::test_nested_readback tests/lab_tracing.py::test_nested_image tests/model_tracing.py::test_chat_projection tests/tool_tracing.py` 6 项通过。改动 Python 文件定向 pylint 10/10，调整后单独复查 app/model_inputs.py 10/10。全量由集成统一执行。
