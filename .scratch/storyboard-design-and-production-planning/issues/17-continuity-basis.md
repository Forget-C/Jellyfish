# 17: 多前场状态与承接说明

**What to build:** 同时读取钥匙和手伤，区分已有状态、补充说明与必须等待的实际成果。（S09a 用户故事 11、12、14、37）

**Blocked by:** 06, 11

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-05、B-07

- [ ] 第三场同时使用第一场左手钥匙和第二场右手伤，显示各自来源、时间及适用参与者，无需前两场都已完成分镜。
- [ ] 分别以已有状态和创作者明确承接说明满足条件。说明不足时指出仍缺哪项事实或前场成果，不据相邻场号猜测。
- [ ] 区分仅保存说明与保存并继续，前者重开仍可查且不启动任务，后者只推进已授权部分。
- [ ] 缺特定造型、选片或承接素材时仅相关位置保留等待，已知动作仍可设计，不假设前场成功。

## Comments

### S09a 多前场状态与说明实测

906f5f574 已含 06、11。23b052226 以 PlanDirection.carry 保存方案侧手工引用，按来源条目、目标条目、适用参与者和事项区别位置，不改正式剧本。仍读改编稿已有的 continuity 引用，不将待选素材当成现有成果。可选字段缺省不输出，无迁移。2a92f38ae 合入 43e9f09e8，以本树隔离 workload 的 /openapi.json 和 pnpm --dir front run openapi:gen 重建冲突文件，相对集成只增加 PlanCarry、PlanDirection.carry 与导出。b801e5644 补预览、保存、授权及异常反馈。

- 17.1、17.2、17.4。backend 无 .env，合成 SQLite、独立存储与本机回环。公开 PUT 首败 422，direction.carry 未识别。补后空白说明、同场来源、错用前场参与者和重复引用各 422。第三场开门受控任务 88fc04b1 经 Worker、Deep Agents、plan-storyboard、read_direction_scope，实收两次请求、一次工具、零纠错，另有上游身份一次。工具同时读到晨间左手持钥匙、午间右手伤说明和 pdoor。衣袖待选片、伤妆待造型、门口待承接素材均局部标记，开门仍有候选。另一房间正文未发送，重读方案无变动。只核对明确字段和空白，不证明非空自然语言说明的语义完整性、真实模型判断或素材就绪。
- 17.1、17.3。根目录 Node 24.22.1 执行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --carry，37117、38117。首败等待新增承接说明按钮超时，补后 Chrome 章 348ff504、方案 76112dc0、任务 3e1831d0。第三场选第一场左手钥匙，仅保存后退出再开任务列表不变。选第二场补右手伤，保存并授权只产生本场待审草案，工具反馈含两处状态，重开与历史返回可见，未建画布、媒体请求不变。浏览器沿用 11 固定空厂回包，开门样本另见受控 V2。三次浏览器临时目录已清理。未验真实费用，未观测用量未知。自动等待交 18，媒体正对照留阶段联验。
- backend 执行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_{carry,draft,staging}.py tests/agent_validation/test_shooting_dependencies.py -qs` 共 19 过。涉及后端文件 pylint --persistent=n 为 10.00，前端 pnpm --dir front run typecheck 通过。97589f9f2 合入 12 的 07c355698，保留两项授权文案、独立审查回包和隔离端口。重跑 test_plan_carry.py 通过，任务 3a94eeab 现为三次文本请求，含一次独立审查、一次工具、零纠错。类型检查和上述 --carry 同过，章 f0b0eb33、方案 be5e86fa、任务 b8ee3ee4，第四次临时浏览器目录已清理。
- 同步 c9bc74541 后，从合并后隔离 workload 重建 OpenAPI 和客户端，核对相对 22 仅 PlanCarry、PlanDirection 两个 schema 有差异。backend 下 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_{carry,split}.py -qs 五项通过，任务 adf57eda。前端类型检查与 --carry 复验通过，章 6075de7b、方案 4dce5018、任务 22c75ce7，临时目录已清理。
