# 30: 生成、发现和修正分项验证

**What to build:** 用核定剧本与正确及错误样本分开统计初稿问题、漏报、误报、修正及新增阻断。（S09a 用户故事 37、51、52、54、60、65、120、129）

**Blocked by:** 13, 15, 29

**Status:** ready-for-agent

**验收边界**　复用 S02a 无模型 V1 和受控 V2，分别以实际契约和公开任务、隔离库、实际 Worker、Deep Agents、Skill、工具及本地受控提供方取证。固定样本和预期，不运行真实模型或媒体任务。

**规格对照**　B-06、B-07、B-08、D-02、D-03、D-06、D-07、J-02

- [ ] 固定核定剧本、专业设计、正确样本、允许差异和应保留项，分别运行生成、独立审查及局部修正，标准答案不回送给被验 Agent。
- [ ] 逐例注入敲两声或四声、提前转身、错发声者、重复台词、提前揭示、换手、错误时长、漏镜及无依据新增，另测合理重现、转交与误解。
- [ ] 单列初稿偏差及正确保留，审查逐项给出位置、证据、误报、漏报、命中占已报与应报比例，零分母标不适用。
- [ ] 按获准可修原问题统计解决、残留、新阻断及有效成果保留数。确定性关键条件全对、独立有效成果全部保留，停止和等待不计修正成功。

## Comments

### S09a 分项验证

- 30.1 受控通过。13、15、29 已在 8c330ae4b。人工保存 mill 两条正式动作，门口 5 秒，要求剪影，允许无声回放。每组用同一方案、同一剧本、同一方向。回环提供方排队给出候选和审查答复，评分表留在测试端。独立审查实收仅系统指示和材料、候选、规则核对，生成与审查未改原方案。人工动作只测文字，不代表结构化身份识别或 B-08 全专业补查。
- 30.2 初稿 12 组，正确及允许重现 2 组，10 组各 1 处偏差。应保留的第二镜转交与误解在非漏镜组 11/11 原样保留。正确组未报，合法无声回放被受控答复误报重复敲门。其余位置与依据如下。
- 30.3 门口第 1 镜依据 gate 正文，敲两声报少一声、四声报多一声、提前转身报动作提前、错发声者报说话者错误、重复台词报多说一次、提前揭示报身份曝光、无依据新增报多出坍塌，换手刻意漏报。另两例提供方均未报，规则独立报 gate 第 1 镜要求 5 秒实为 4 秒、pass 位置 0 缺少承担镜头，依据为转交与误解原文。合并命中 9/10 已报、9/10 应报，误报 1、漏报 1。规则单看这两项为 2/2，正确组单看命中占已报、应报均不适用。V1 另核次数、先后、重现、发声、交接和人工约束。以上为固定回放，不能外推真实模型质量。
- 30.4 同一门口动作停在两声，独立授权三次补齐后续。仅补门未开仍残留 1，补齐但提前露面新增阻断 1，二者采用均 409。保留剪影的补齐获准写入 1。候选原问题解决 2/3，最终采用成功 1/3，停止不算成功。相邻转交镜 3/3 完整保留，阻断时原稿 2/2 不变。每个生成含独立审查及每个修正含复查各实收 3 次，不含准备共 45 次。
- 首败场记 V1 的 boardReady 读取缺失的 structured_script.scenes，渲染夹具补入同一份正式剧本。V2 沙箱禁回环绑定，获准后首败为候选规范化含空 sound，改为显式传入。无生产、迁移、公开契约改动。真实语义和费用未验，用量未观测部分未知，视频正向对照、浏览器及 MySQL 并发另验。
- 复建使用无项目 .env 的独立票树，前端 pnpm 10.34.10 在根目录执行 `pnpm --dir front install --offline --frozen-lockfile`。backend 下 Python 3.12.7 执行 `uv sync --frozen --offline`，Node 25.9.0 在 PATH 首位。8c330ae4b 运行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_constraints.py tests/agent_validation/test_shooting_dependencies.py` 18 过。快进 37da1d36c 后 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_quality.py tests/agent_validation/test_plan_constraints.py` 7 过。临时 SQLite、存储、回环提供方及 Worker 由 workload 退出清理，保留票树供合并。

### 集成复验

9476cc2dc 合入 3bc368cba。在无 .env 的集成树 backend 用相同锁定环境执行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{quality,constraints,staging,still}.py tests/agent_validation/test_shooting_dependencies.py tests/agent_validation/test_shooting_recovery.py::test_reference_and_suggestion`，22 过。T39 记录的 shootingContinuityV1.mjs 缺 plan.structured_script 已修复，原失败用例及同组回归通过。受控回放误报和漏报各 1 仍保留。PlanShots.tsx 三处 eqeqeq 另待修复。
