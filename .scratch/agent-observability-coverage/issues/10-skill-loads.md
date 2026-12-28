# 10: 技能加载与归属

**What to build:** 辨认预加载、直接加载和工具加载，同一次加载只呈现一次。（S01b 用户故事 42、48）

**Blocked by:** 09

**Status:** ready-for-agent

**交付批次**　S01b.1 公共观测能力补齐。复用 S01a 独立观测入口。公共调用优先沿用现有插桩和原生回调，仅补实际缺口。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 在已有预加载、直接加载和模型通过工具加载的代表路径上，辨认技能身份、可用版本、执行归属、结果和耗时。
- [x] 核实同一次加载经工具已完整呈现时无重复记录，多次实际加载、拒绝或加载失败按实际发生区分。
- [x] 在直接调用与委派上下文中验证归属隔离。加载处不复制技能正文，不增加使用次数统计、选择理由或遵循效果判定。

## Comments

从 93d78c303 起步，集成至 fdea2517e。Python 3.12 清空继承环境，使用本票代码、合成画布、临时库、回环受控提供方及独立原生内存导出。

- 产品技能直接读取原无观测，点名预载最初误标直接加载。现按目录元数据及首轮实收核对身份、版本、来源与读取耗时。缺失文件仍抛原异常，修复失败状态后未导出路径。
- 两次同参读取和一次未知标识，起初只有两条脱离工具的记录。现按三个调用编号对照下一轮实收和工具记录，前两次成功，未知请求拒绝且不记录传入标识。原工具耗时包含其他步骤，另补读取毫秒数。加载处不采正文、选择理由、次数或遵循判定。
- 实际委派返回专项建议、两条公开加载完成事件，原先误标直接读取。现沿委派工具父级核对分镜角色，随后独立直接读取不带角色。同批同角色的具体任务区分留给 11。
- backend 下运行 `python -m pytest -q tests/skill_tracing.py tests/tool_tracing.py tests/test_canvas_assistant_skills_api.py tests/test_lab_execution_access.py -x --tb=short`，35 项通过。调整计时起点后复跑 skill_tracing.py，5 项通过。定向 `python -m pylint app/tool_tracing.py app/services/product_skills.py app/services/generation_canvas/assistant_skills.py tests/skill_tracing.py tests/tool_tracing.py app/model_inputs.py app/services/chat/lab_access.py app/services/generation_canvas/assistant_delegation.py` 10/10。另查 app/observability.py 有既有 R0911，本票只补白名单，已报告集成。未验跨进程、资源或 Phoenix 界面。
