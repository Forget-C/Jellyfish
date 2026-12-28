# 31: 制作片段与提示词编写

**What to build:** 追到参考绑定和两种编写方式，验证规则编写与模型生成的区别。（S01b 用户故事 27、60、74、75、82）

**Blocked by:** 06、16

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 以已核分镜输入核对镜头到制作片段的规划、目标能力和参考绑定，在已有标识可用时定位片段及引用顺序。
- [x] 对照规则拼接和 Agent 编写的实际输入、候选、审查与采用。只按已发生的调用归集，复用或程序拼接不产生虚构生成请求。
- [x] 独立核对受控实收和方案重读，确认实际选择与视频零请求边界。不得逐图建 Span 或计算新的内容指纹。

## Comments

- 从 facb1e9cb 核对 06、16，450aec073 实施，4cd128aaf 同步 c6a1a3b4a。初次双道具样本业务成功、文本实收 6 次，OTLP 缺任务。与 30 复用分镜任务入口后仍缺制作卡记录。补充 storyboard.prompt 后，以任务定位两个制作单元，镜头卡、片段、次序、目标模型、主体参考模式、5 秒时长和绑定与实收及画布重读相符。每段单张合成参考，预检依次选中红伞、蓝伞，审查实收提示词与落地一致。三段重写首段复用，实际编写共 5 次。
- 前端 stillDraft 使用位置意图与摄影设计，缺设计返回提示。规则草稿未写入、零请求。选卡助手只提交所选卡的候选，批准后重读一致，其他卡不变。模型记录与文本实收均 3 次。各窗口预先校准文本、图片和视频端点，业务期间无媒体请求。仅复用既有标识，绑定按输入次序最多 32 项，仅导出 32 位小写十六进制标识，未新增指纹或逐图记录。单段多图顺序、其他模型能力未穷举。未访问 Phoenix 界面。
- backend 中复用共享 Python 和前端依赖，独立 API、Worker、回环提供方和 OTLP，执行 `python -m pytest -q tests/production_tracing.py --tb=short -x tests/agent_validation/prompt_writing.py 'tests/agent_validation/test_production_segments.py::test_production_segments[looks]'`，5 项通过。定向 pylint 检查 app/output_tracing.py、app/observability.py、app/task_worker.py 和 tests/production_tracing.py 为 10/10，缓存写入受限。全量验证由集成统一执行。
