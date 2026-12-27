# 36: 局部重排与手工接点保护

**What to build:** 只重排指定片段，无法保住两端状态时先核对扩大范围或调整拍法。（S09a 用户故事 80、87、88、90）

**Blocked by:** 35

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　E-06

- [ ] 只指定中间片段重排，复用有效位置和既定模型，保留人工接点、两端交接状态及未选片段。
- [ ] 分别提交可衔接和首尾冲突的候选，检查动作、持物、运镜、声音、余量及成本变化，明确哪一端无法满足。
- [ ] 需要改前后段、放弃参考、扩大范围或调整拍法时先给取舍，可换模、改段、加余量、转外部制作或只留设计。
- [ ] 取消或失败重读原规划，采用后仅批准范围变化。手工调整不暗调智能规划，获准重排不生成视频。

## Comments

### S09a 36 局部接点重排

从 37da1d36c 复用 35 的结构任务、工具、能力核实与采用。0a8bcf551 独立扩展 StructureRequest，例如 `{"action":"handoff","ids":["本镜 UUID"],"cut_ids":["p1","p2"]}` 只授权重选 p1 和 p2 的结束接点，按连续主位置编号指定。省略 cut_ids 沿用整镜判断。无迁移。同步 37 时 OpenAPI 单行冲突，在 75571b5d6 按隔离实码重新生成。再同步至 9771423d9。

1. 受控 V2 通过。十二秒跟拍，五段中仅开放 4、6 秒接点。实际工具反馈的可选组合为 2–9 秒内六个区间，模型只回该范围终点及交接状态。采用后首尾 2/2 原样保留，中段沿用 p1 和原模型。空、末段、跳选、倒序和重复编号均 422，无额外外发。
2. 受控 V2 分别拒绝起点右手持伞改左手、终点跟拍停改继续和擅加 12 秒终点。采用可接续建议后三声和次数保留。仅核对显式交接状态，不能识别理由文字内部矛盾或真实表演质量。浏览器整镜生成次数 4 → 3，计划生成 20 → 15 秒，余量 8 → 3 秒，实际费用未知。
3. 冲突提示区分起止端和原状态、候选状态，列出扩大范围、调整拍法、换模、改段、余量、参考、外部制作与暂留设计。选择由人决定，不自动改参考或外发。仅验证提示及保护，不签收外部制作执行。
4. 真实浏览器从手工拆段、改次数到勾选 5 秒接点，暂不采用重读一致，重新打开采用仅合并 2–7 秒。末次章 4d1a3c00、方案 eb4c8542、镜 43b0724b 修订 5，桌面及窄屏重读通过，增量两次文本调用。另在独立 V2 观测上游 1 次、三次失败和一次成功各 2 次，共 9 次均为文本请求。实际模型语义、费用未验，未观测用量未知。阶段视频正向对照、MySQL 并发接管重放及累计用量另验。

首败保留。旧接口提交 cut_ids 在任务受理时报 HTTP 错误，新增字段和可选范围后通过。首端冲突原先误判 succeeded，逐端核对后两端反例均失败且重读原案。浏览器首次等待允许调整 5 秒接点超时，补勾选和对照后通过。typecheck 首次因 Array.at 不兼容失败，改用下标后通过。

无 .env 票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 执行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。沿 35 的 workload(回复队列，回环提供方) 读取 /openapi.json，替换集成契约中 StructureRequest 后深比较相等，再写入并运行 pnpm --dir front run openapi:gen，仅保留该模型变化，移除生成器多余尾空行。

- backend 下 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{handoff,margin,structure}.py tests/directing/test_plan_video.py --tb=short` 15 过。
- 根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --local-handoff` 两次通过，沿用受控浏览器服务，Vite 既有 CSS 嵌套及动态导入警告。37136、38136 已释放，三个本票浏览器临时目录已清理。pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/ShotStructure.tsx 均通过。
- backend 下 uv run pylint app 10.00/10。

### 集成复验

2bb172527 合入 01559c249。保留 --local-handoff 和 --spans 的独立端口。隔离 workload 重取契约，仅 StructureRequest 变化。临时生成客户端忽略空行无差异，前端 typecheck、ShotStructure.tsx ESLint 通过。

集成树无 .env 的 backend 使用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{handoff,margin,structure,staging,alternative}.py tests/directing/test_plan_video.py --tb=short`，22 过。上述浏览器入口 --local-handoff 章 4b686a3b、方案 9295d75a、镜 999fe02b 修订 5，--spans 章 f0d5660b、方案 56658fe7、镜 81903392 修订 2，分别通过。两处浏览器目录和临时客户端已清理。未验同一方案组合。
