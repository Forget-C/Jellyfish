# 74: 末笔争用与明确追加

**What to build:** 争用最后额度只准合法请求，说明占用、未知和保留结果，重复追加仅生效一次。（S11 用户故事 67、98、99、104）

**Blocked by:** 71, 73

**Status:** ready-for-agent

**规格对照**　J-05

**验收边界**　经原公开入口、隔离 MySQL 与文件存储，使用独立窗口或获准会话控制操作顺序。后台走实际 Worker，逐次核对决定、调用、实收及重读，串行不能代签并发。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 并行争用最后可用额度，对照工具、修正和待结请求的真实占用，只允许预算内的工作外发。
- [ ] 额度不足显示所涉对象、保留成果、已用、剩余、未结、可追加范围和影响，无法核实的费用保持未知。
- [ ] 明确追加经两端重复提交只生效一次。拒绝、硬限制、撤权或停滞不能靠追加和换入口绕过。

## Comments

从 4114f79c9 对照 71 的未结占用与 73 的同轮累计。沿用原操作账本和问题答复事务，不另建追加机制。画布续接问题补充本轮用时与余额、设计已结和未结请求数、剩余请求、费用未知及保留成果。模型请求已结不代表实际费用可核实。S01b 沿用答复、原轮、后继轮及外发回执，判定不读 Trace。S02g 无新增任务入口、读写、模型、迁移或 OpenAPI 变更。

- 先在 backend 独立临时 SQLite 运行 `python -m pytest -q tests/test_canvas_assistant_api.py::test_budget_question_preserves_design_and_requires_explicit_continuation`，原说明未显示用时，5 败 1 过。补充后 6 过，含无明确选择 422、非发起人 403、相反决定 409、硬限制 360 秒最多补 60 秒、补后仍不得超量外发。另跑 tests/agent_execution 下 test_extension.py、test_continuation.py、test_control.py 共 99 过。授权、停滞及硬限制的受控测试不代签真实跨入口撤权。
- 按 S02e 双场分镜 [69 回放](../../agent-execution-shooting-production/evidence/69.md) 命令，在专用回环 MySQL 8.0.39 jf11-74 端口 33674 每组新空库，实际 API、Worker 和本机流式提供方。requests、tools、corrections、review 各交换 a/b 先后共 8 过。每组待结请求 1，末次请求组实收 3，另三组各 8。每次只有先占方修改，后方分别因请求、工具、修正、必要复核预留被拒，已保存原稿仍可核对。未覆盖跨批次。
- 画布沿 73 隔离配置，Chrome、Node 24、18682/17682、每次新库和独立媒体目录，改用 `CANVAS_ASSISTANT_CONTINUATION_ONLY=1 PLAYWRIGHT_CHANNEL=chrome node front/tests/canvasAssistant.browser.mjs`。首轮第二窗口未配置测试后端，找不到打开按钮；补同源配置后第二轮冷启动超 8 秒，按既有流程预热 Vite，实测超时值不变。第三轮 jellyfish_check_s10b74_s11i74_1798535290_26008 两个独立窗口分别生成答复，等两端都提交后同时放行，均 202 且回执一致。自由画布 2257fedb 到 e671ca27，实收从 3 到 5，MySQL canvas_assistant_turns.execution_progress 的 layers.operation.increments 仅后继有 80 秒。场次 8950952f 两端暂缓仍是原轮，累计实收保持 8，没有增量。答复再重放没有新调用，预演保留，画布未写入。
- 查库发现已结 3 次、未结 0 次时仍预占输出 196608 Token。补测有无回报，原说明再现 5 败 1 过；分开说明输入输出预占后 6 过。此处的 Token 数不是账单。
- a76a0a881 的最终文案在 jellyfish_check_s10b74_s11i74_1798535374_28919 复验，c2f8d348 到 c388e2f0 仅后者增加 80 秒，累计实收 3 到 5，输出预占 196608 到 262144；6b833e57 暂缓无增量，实收仍为 3，输出预占 196608。两端均保留后续重放与重读检查。未证明同一场景跨入口撤权、停滞后改走其他入口的产品阻断，未核实真实费用，不扩签其他入口。
- 前端 typecheck、Node 语法、git diff --check 通过。uv 不在 PATH，用现有只读依赖的 Python 在本树 backend 运行 `python -m pylint app` 两轮均 10.00/10。保留 Vite 嵌套 CSS、动态导入和 Node 弃用提示。只跑上述定向旅程，未跑全套。
