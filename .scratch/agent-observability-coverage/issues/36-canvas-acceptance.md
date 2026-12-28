# 36: 选片、验收与建议优化

**What to build:** 沿受控成果区分生成、选片、历史另存验收、建议及实际优化。（S01b 用户故事 37、79、81）

**Blocked by:** 16、35

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 用已返回的受控成果核对生成终态、选片、保留备选及历史另存后验收。沿已有卡片与成果标识定位实际验收对象。
- [x] 分别对照验收意见、忽略建议、按建议修改与用户再次主动生成，核实建议本身不产生虚构写入或重新制作。
- [x] 以实际受控实收、保存回执及重开后的选用状态判定业务。无需追踪普通预览，不将未选用的素材误报为生成失败。

## Comments

- 从 8a414d31d 复核 16 和 35，实施 52e6c75a3。独立章节画布使用合成图片和回环兼容接口，API、Worker、提供方及 OTLP 分开核对。先有两次生成成功、保存回执和重读，缺选片记录。补齐后确认第二轮选片与第一轮另存的备选各有独立的卡、运行及文件编号。历史另存以文档保存为准，普通预览不记录。
- 默认文本模型无法验图，改用本地受控的百炼兼容视觉配置。只实收一次验收，像素通道值 1 对应第一轮，报告固定的文件与另存内容卡一致。首次缺报告关联，补齐后 canvas.review 的验收卡、目标卡、报告和文件号与回执一致，Worker 以该记录为父级，报告有风险意见及建议。只导出建议有无。
- 忽略建议时重新读取修订未变，图片实收仍为两次。手动按建议修改提示词并保存也没有图片请求。首次缺修改记录，补齐后提示词变更卡和保存修订可核对。第三次主动提交才收到新提示词，重开后当前输出已变，仍选第二轮并保留第一轮备选。未推断用户修改的动机，未覆盖视频实收、助手代改或界面操作。
- 保存时只比较已有文档，编号沿用 UUID 或 32 位小写十六进制限制，列表超过 32 项或编号不合规时省略。整批导出检查未见测试私密标记、建议及证据原文、媒体或业务链接，提供方未收到私有交接字段。
- backend 中运行 `python -m pytest -q tests/canvas_review_tracing.py tests/canvas_tracing.py tests/test_generation_canvas_post_visual_checks.py tests/test_generation_canvas_saved_media.py tests/api_tracing.py tests/worker_tracing.py -x --tb=short`，前 33 项通过，随后 Worker 隔离测试在同步 7ba5045f1 时读到 output_tracing.py 合并冲突标记。保留两票实现，4f6027db0 重跑 `python -m pytest -q tests/canvas_review_tracing.py tests/worker_tracing.py tests/api_tracing.py -x --tb=short`，7 项通过。改动的六个 Python 文件执行 `python -m pylint --persistent=n` 为 10/10。全量由集成统一验证。
