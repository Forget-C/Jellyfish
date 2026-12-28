# 48: 首次 Phoenix 人工核对

**What to build:** 按任务或操作检索实际调用，人工定位受控失败并记录诊断局限。（S01b 用户故事 1、12、39、63、85、93）

**Blocked by:** 42、43、45

**Status:** ready-for-agent

**交付批次**　S01b.3 整体覆盖与独立验收。按同一集成版本独立核查，复用仍适用的证据，补验差异和缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。保留历史结论及未验证范围。

- [x] 首次集中接入验收仅安排一次 Phoenix 界面人工核对。使用已通过信息保护检查的同版受控场景，按已有任务或智能操作标识检索。
- [ ] 人工辨认 API 和 Worker 的关联与时序，对照获准的模型输入输出、工具参数与结果，沿实际调用指出一次受控校验失败的步骤、原因及停止位置。
- [x] 说明能直接辨认、需要业务旁证与仍不可见的内容。缺关键证据保留待验或失败，不用内存检查抵算，不保存原始追踪或提示词副本。
- [x] 记录本次人工结论及必要操作说明。不得建设界面自动化、改造 Phoenix、要求逐功能重复检查或加入常规回归。

## Comments

### 首次人工核对（工具展示未通过）

从 da0ebb56c 起步，同步至 3d6650171，复用 42 的合成章节重放组与 45 的保护检查。起步版相对 42 样本版本 fc144eb91，backend/app 仅在工具名清单增加 submit_analysis_task，不影响本次章节首读。

用户在本机 Phoenix 23.0.0 的 jellyfish 项目用 `attributes['task.id'] == '2061d37492c84f2780c14df25423e2a9'` 检索。Traces 页找到以下两条，Spans 页本次未搜到，原因未确认。

- `122e1545ea5a6bec88d89dbcd462f98f` 只看到一个 `POST /api/v1/studio/chapters/{chapter_id}/analysis/tasks`。
- `9b71987ff633f94ea6565de11a6d1d5e` 依次看到 POST → task.execute → thread → chapter.read → model.invoke。

以上为用户直接看到的调用顺序。重放身份和实际外发次数另见 42 的回执与受控提供方实收。
用户还在 9b7198… 找到 `output.validate`，首错为 `classifications.1.events.0`，类型 `value_error`。结合 42 核对的执行控制流，Reading 结构校验拒绝后未进入原文定位。这一停止位置由代码旁证，单凭界面首错无法拆出全部关系问题。

修复后的模型回环样本经 API 核对，合成 `turn.id` 为 `1d82aa22e9a6480da4461c073dc7c8b4`，不对应实验室轮次。用户在 Trace `5f6d322c2c904b642a68d3bebf130d0d` 看到两个 Span，确认 input 和 output 可见。

### 工具展示与接收差异

同一次人工核对中，用户在两条工具样本的 input 都只看到函数名和类型，第一条没看到 arguments，第二条 output 只看到模型名。工具参数和结果未通过人工核对。未再安排界面检查。

只读查询本机 `GET /v1/projects/jellyfish/spans?limit=1000`，按 43 的 turn.id 汇集 model.invoke，按 start_time 排序。各次调用分属不同 Trace，以下是同一轮内的时间顺序，不能据此证明父子关系。

- read_canvas 从 f8eb62… 到 `123349c6ff4c625a71cbc76608de8e13`。后者 input.value 有 call_1、空对象参数和 509 字符提示，无法逐字还原结果。
- inspect_artifact 从 000795… 经 b4a3b8… 到 `d3ac861f1f3a33feb07b6985cc9762c6`。末次 input.value 有 call_1 与“红色”，没有 arguments。结果在下一次模型输入中，不能从该次模型输出判断工具返回。
- 两条末次调用都有 output.value。API 字段存在与用户看到的内容不一致，不能抵算界面通过。43 的受保护样本早于 3d6650171，该版在 model_inputs.py 增补省略标记，未将消息映射到 llm.input_messages。旧样本不能验证新标记。

只读核对本机 Phoenix 23 静态包 index-CuSmeHB_.js 的 J8e、F5e、mH 和 I5e。输入初次选择首个可用视图，顺序为 Messages、Tools、Raw、Prompts。两条末次调用均无 llm.input_messages.*，有 llm.tools.*.tool.json_schema，默认优先展示 Tools 的声明（type、function.name），Raw 才对应 input.value。这与反馈相符，无法确认当时选项或解释输出只见模型名。后续可评估将获准消息映射到 OpenInference 消息字段，先核对保护与容量边界。

本票仅核查，未修改采集或 Phoenix，未保存原始追踪，未执行界面自动化或新增回归用例。以人工反馈判定可见性，代码和 REST 仅作旁证。
