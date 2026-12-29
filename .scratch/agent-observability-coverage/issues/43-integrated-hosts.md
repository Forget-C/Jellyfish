# 43: 多宿主与流程联验

**What to build:** 对照实际交互、委派、后台接续及已合入流程，核实归属且无重复执行。（S01b 用户故事 15、19、43、46、47、56、58、59、92）

**Blocked by:** 41

**Status:** ready-for-agent

**交付批次**　S01b.3 整体覆盖与独立验收。按同一集成版本独立核查，复用仍适用的证据，补验差异和缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。保留历史结论及未验证范围。

- [x] 在同一集成版对照直接试模、同步或流式轮次、嵌套工具、专业委派、等答和后台接续。直接任务沿用原宿主，后台路径核对真实进程和 Phoenix 接收。
- [x] 用原有标识对照实际调用上下文、工具结果和后续输入。核实并行、换主和断线恢复没有串用归属、重复外发或重复归集。
- [x] 用真实 LangGraph 核对公共确定性路径，已合入的业务流程再按真实入口核对复用、局部等待、先核回执和调用保护。无模型样本不抵算实际助手或跨进程协作。
- [x] 按业务回执和受控实收复核结果，修复后复验受影响路径，未具备的双向调用或专业流程列明接手点。

## Comments

从 41 的 86f69f899 及集成 a378ae000 起步，应用 03064320e。修复 5410cc34a，同步 f893980eb 仅增 42 记录。无 .env 的本票 backend，原仓库共享 Python 3.12，PYTHONPATH 为本票 backend，禁写字节码，NO_PROXY 和 no_proxy 设 127.0.0.1,localhost。临时 SQLite、合成文本与内存色块、本机受控提供方、默认父采样。以下测试用 python -m pytest -q -x --tb=short --show-capture=no，首次沙箱拒绝回环绑定，获准后执行。

- tests/{model,stream,assistant,tool,delegation,workflow,workflow_recovery}_tracing.py tests/lab_tracing.py::test_nested_image 共 36 通过。直接试模与同步、流式会话各实收一次，无后台任务。图片只交解读调用。并行委派按子任务实收和下轮建议核对，重复请求复用。画布重读快照时提问已暂停，停止后拒答维持五次实收，答复组第六次携原 call_3，重送不增，卡片与修订不变。未模拟画布进程重启。
- 真实 LangGraph 核并行合流、依赖未齐时独立分支继续、原提交重放及检查点和生效回执分离、递归拒绝无动作。检索 app 除公共包和 workflow_tracing 外尚无 standard_workflows 业务接入。确定性样本不代表双向助手调用或跨进程流程。S02f.2 接实际业务入口，.3 复核迁移，.4 和 S11 接专业互调与授权。
- tests/lab_tracing.py::test_nested_readback tests/lab_tracing.py::test_reconnect tests/delegation_background.py tests/takeover_tracing.py 共 8 通过。本机 OTLP 临时端口，独立 API、Worker。核摘要引用与三段回读、断流重连和重送仅一次实收。精简换主后有回执复用、无回执保持未知、发送前中断零实收。迟到取消仅原调用结算，已采用不重写。强停前导出不作外发依据。
- 首次 Phoenix 核后台精简实收正常但提交工具名缺失。追加 tests/delegation_background.py 断言复现 KeyError，补固定工具名到 KNOWN_TOOLS，保留非空参数及结构化结果正文省略。修复后该文件与 tests/{model,tool,delegation}_tracing.py tests/lab_tracing.py::test_nested_image 共 20 通过，python -m pylint app/model_inputs.py tests/delegation_background.py --persistent=n 为 10/10。
- 独立联验用临时脚本复用 delegation_background 的业务段，两进程均传 tests.api_phoenix.ENDPOINT（127.0.0.1:6006/v1/traces），按回执 task.id 从 jellyfish 项目 REST 核收。修复后 1218a11f9ecf47008837b550e044b81f 的 task.execute 同链父项为 submit_analysis_task，call_1。主答结束时任务排队，第二笔实收含该任务号，工具反馈与下轮输入均标 116 字符。启动 Worker 后第三笔收到精简原文，成功结果一致，后台模型不带主轮次。
- 另以临时 pytest 样本复用 tool_tracing.run_turn 和 lab_tracing.test_nested_image，通过保护检查后用原生 OTLP HTTP 导出器发送内存样本并核 REST 与末次 LLM input.value 一致。前者 turn.id 44911c8968da408286de770e5e8ed692 可查 read_canvas 参数 {} 及 call_1 的 509 字符提示，长度不证明逐字相同。后者初漏 app-handler-file 导致建会话失败，恢复原 fixture 参数后 turn.id eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee 可查 inspect_artifact 返回给模型的“红色”。两者仅供 48 界面定位，不计跨进程。未查看 UI。
