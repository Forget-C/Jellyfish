# 28: 智能划分与补分析

**What to build:** 辨认可复用理解、实际补分析和划分失败后独立保留的成果。（S01b 用户故事 67、72、91）

**Blocked by:** 16、20

**Status:** ready-for-agent

**交付批次**　S01b.2 存量专项集中补齐。先核实公共覆盖，只补现有业务关键区别。已合入的路径按适用版本复核，缺证或未具备的范围明确交接。

**验收边界**　仅使用获准合成材料，模型及媒体请求限本地受控提供方。业务按回执、实收或实际动作独立判定，仅独立观测验收检查 Trace。首次 Phoenix 界面人工核对留给 S01b.3。

- [x] 从当前可使用的划分入口对照已有理解直接复用、按需补分析和实际划分，查明请求分别处理了什么。
- [x] 在补分析成功而划分失败的受控场景，分别核对原任务、可保留草稿与正式成果，定位失败边界。
- [x] 按集成版核实旧入口是否仍可触发。已退出时列明替代入口并核实其现状，禁止为补证重新启用旧流程或继承旧验收结果。

## Comments

- 范围基线 2b45e80eb，核实 16、20 的合入和验收记录，从 93688ec02 实施 f6189a5ed。同步 7ba5045f1 后在 a42079494 复验。无业务 .env，临时 SQLite，独立 API、Worker、回环流式提供方及 OTLP/HTTP 接收端。只核实本版公开入口，不复用历史通过结论。
- 草稿 POST …/storyboard-drafts/{draft_id}/analysis 仍可触发。完整分类首次成功但缺 task.execute，接入后实收整章和三段分类一次，直接复用，产生候选。缺中段分类时先实收 [4,11) 一次，整章划分收到补齐的分类后受控返回 429。首次缺理解来源，补齐后可见 chapter.read、检查点成功后的 supplemented 和 division.generate 失败。重开原任务失败，草稿无场次和候选，提示同依据重试可沿用。重提只实收一次相同划分输入，成功产生候选，新任务关联原任务并标记 checkpoint，原任务仍失败。正式章节理解和分类未被补分析覆盖。
- 独立工作台 POST …/directing/chapters/{chapter_id}/division/tasks 仍受理，首次也缺任务传播。补齐后实收整章一次，重读建议为 unsaved。划分返回只表明生成和解析完成，不证明正式保存。仅为划分增加固定来源与结果码，复用已有线程、模型和阅读记录，无新增业务查询或模型调用。不扩大到同目标的拍摄检查，不推断前端可见性，未查看 Phoenix 界面。
- 初次回归发现精简任务隔离样本缺 target_type，已兼容。一次运行遇同步冲突标记，作废。保留双方入口、线程和白名单后在 backend 运行 `python -m pytest -q tests/division_tracing.py tests/worker_tracing.py tests/output_tracing.py --tb=short --show-capture=no` 8 项通过，另跑 `python -m pytest -q tests/direction_tracing.py --tb=short --show-capture=no` 2 项通过。修正测试实收列表解包静态提示后 `python -m pylint --persistent=n app/observability.py app/output_tracing.py app/services/chapters/analysis.py app/services/one_shot_agents.py app/task_worker.py tests/division_tracing.py` 为 10/10。
- 再同步 facb1e9cb，保留画布验收与划分各自的任务筛选。c7c617ab4 上 `python -m pytest -q tests/division_tracing.py tests/worker_tracing.py tests/canvas_review_tracing.py --tb=short --show-capture=no` 6 项通过，复查 `python -m pylint --persistent=n app/observability.py app/output_tracing.py app/task_worker.py` 10/10。
