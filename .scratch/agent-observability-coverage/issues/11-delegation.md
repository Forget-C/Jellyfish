# 11: 专业委派与主回复

**What to build:** 辨认实际启动的子 Agent、阻塞与复用，查到返回给主助手的建议。（S01b 用户故事 37、43、44、48、56）

**Blocked by:** 09

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 以同一受控模型分别承担主助手和创作子 Agent，核对专业委派的实际范围、发起方、独立返回与主助手后续输入。
- [x] 对照实际启动、依赖未满足、已复用和部分失败。仅真正执行的子 Agent 有调用时间，已有回执可辨时不补造子调用。
- [x] 依照真实工具和 Agent 层级，对照受控实收确认主助手是否收到建议。不得据此推断正式采用或重建一套依赖树。
- [x] 并行委派结束后保留各自的业务归属，建议返回、主回复完成与可能继续的独立工作分别表达。

## Comments

在 93d78c303 起步，复核 09 的回环样本和原生工具回调。同步 fdea2517e 后 39 项定向测试通过。同步 bb57aa5c0 时保留 10 的技能入口与工具白名单，解决冲突中的语法错误后，在 190388965 复验。Python 3.12 清空继承环境，使用当前工作树代码、临时 SQLite、合成画布、本机受控提供方和进程内原生导出。

- 首次回环实收已有建议，导出缺委派工具名称、实际子调用和独立返回。现由主助手请求的工具调用关联子 Agent 和模型。子模型仅收到分配的一张卡，主助手后续实收同一调用的建议。只展示获准纯文本，混合标记的建议仍交付但整个字段省略。不由可见性推断正式采用。
- 并行样本最初缺批内结果。两项同角色建议用回环屏障确认并发，按委派批内位置对应各自的返回，另两项分别缺审看授权附件、受前置失败阻塞。新工具编号复用首个结果，实收没有额外子模型调用，也没有为复用和未执行项计时。同步 10 后最初技能记录无法区分同角色项，现共用批内位置，不导出任意任务编号。
- 初次合规轮次编号未关联。复用回复上下文后主、子模型关联到同一公开轮次，非规范编号省略。已对照公开 turn.completed 和建议返回。样本未启动独立后台工作，未验证其后续终态。无工具协议的批次、跨进程接收、资源对照和 Phoenix 界面不在本次实测范围。
- backend 下执行 `python -m pytest -q tests/delegation_tracing.py -x --tb=short --disable-warnings tests/tool_tracing.py tests/model_tracing.py tests/skill_tracing.py tests/test_canvas_assistant_api.py -k "specialist or parallel_and_reuse or tool_tracing or model_tracing or skill_tracing"`，44 项通过。对七个改动的 Python 文件执行 `python -m pylint`，9.96/10，仍报 assistant.py 既有 R0916、E1136、R0911、W0611 和 observability.py 既有 R0911。

在 12a510685 补验第 4 项。画布的 CanvasDelegation.run 等待各批子调用，创作建议本身不会继续执行。画布另行生成由 generation_authorization 核对明确数量、选区和保存状态。独立工作采用已有实验室对话 submit_analysis_task 入口，未把两条业务路径拼成一次调用。

- 临时 SQLite、独立 API、实际 Worker、回环提供方及 OTLP 接收端。公开 turn.completed 后会话无活动轮次，任务卡仍排队，主模型两次实收中后一次已有受理任务号。此时才启动 Worker，第三次实收含合成原文，同一任务卡和任务结果接口都成功，结果与合成响应一致。
- 按工具调用编号及任务号核对原生导出，提交工具结束后主回复模型返回，之后 task.execute 以该工具为远端父级开始。Worker 模型归属任务链路，未沿用主对话轮次。执行结果以公开回执为准。此样本不覆盖画布媒体生成。
- 现有传播首次即通过，无生产改动。backend 下执行 `python -m pytest -q tests/delegation_background.py --tb=short -x`，1 项通过。将动态列表解包改为显式实收次数检查后，`python -m pylint tests/delegation_background.py` 为 10/10。
