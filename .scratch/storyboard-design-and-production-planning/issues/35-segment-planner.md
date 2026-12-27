# 35: 智能规划自然接点

**What to build:** 按核实的可行组合选择接点，保留敲击、停顿、转身及运镜连续性。（S09a 用户故事 76、82、83、85、86、89、90）

**Blocked by:** 05, 34

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　E-04、E-05

- [ ] 只有接点、表演或运镜需要判断且已获准时才启动智能规划。实际输入包含本镜意图、前后状态、既有安排、可行组合及本次建议。
- [ ] 给多个可行接点和非法秒数组合，先保留明确剧情、次数、停顿与人工要求，在可行选择中优先自然交接，再比较次数和额外时长。
- [ ] 核对十二秒跟拍、连续动作中切段及跨段对白，承接状态一致，不按模型名虚构参数或为迁就秒数改变表演。
- [ ] 能力冲突返回具体位置和可选处理，未核实的规划不供采用。直接可行的明确安排无额外智能调用。

## Comments

### S09a 35 受控验证

票树 codex-s09a-t35 从 c3d6e8bdc 开始。05 的逐镜落实与 34 的生成时长、使用范围及余量已可用。契约 9b9ec501b 仅扩展 StructureRequest，示例为 `{"action":"handoff","ids":["本镜 UUID"],"guidance":"不要重放第三声"}`，旧操作不带 guidance。实现 18af3fa2e 复用结构任务、工具、共享执行、能力校验及采用入口，无迁移。

1. 授权和输入在本样本通过。直配界面先按声画标注两处以上候选接点，选择一镜授权判断。实际工具反馈核对已存安排、起止状态、意图、可行区间和本次建议。结构任务无授权不会随保存触发。未从未标注的自由文本推测候选时间。
2. 可行组合在受控 V2 通过。声明 5、8 秒，模型名写 12 秒，给出 5、7 秒两个候选点。程序给出五个可行区间，Skill 要求先保留剧情和人工决定，再选自然接点、比较次数与余量。实收选择第七秒。越界、未覆盖、夹带生成秒数、字符串秒数均失败。是否自然由受控回复指定，真实模型语义未验证。
3. 十二秒跟拍在浏览器与 V2 通过。原镜不改，使用 7+5、生成 8+5，原第二声后手向门移动并入第一段，第三声后尚未转身的状态前后相同，次数仍为 3+0、停半秒、对白“开”“门”未丢。采用前重读原安排，采用后独立重读。浏览器桌面与 375 宽重开，费用及实际时长未知。未执行裁剪或制作媒体。
4. 能力变化反例通过。只剩 8 秒时指出 p0 和换模等选择，旧建议采用失败。第一次外发后变更视频能力阻止第二次请求。单段可用或明确两段不受理智能任务。无新增视频请求只核本样本，阶段正向对照、MySQL 接管并发与累计用量另验，未观测用量未知。

首败保留。旧契约拒绝新字段 422，补契约后任务不接受 ends。初版误收字符串秒数，能力中途变化仍成功，单段可用仍受理 200。分别改为严格数字、外发前复核和直配提示。浏览器首次冷启动导航超时，延长本用例导航等待后复现缺 handoff 选项，补界面后两次通过。

复建用 Python 3.12.7、Node 25.9.0、pnpm 10.34.10，无 .env 独立票树。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。隔离 workload(Replies(), provider_handler=observe) 从 client.get("/openapi.json", timeout=70) 成功后写入 front/openapi.json，再 pnpm --dir front run openapi:gen。去除无关末尾空行后仅 StructureRequest 变化。

- backend 下 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{handoff,margin,structure}.py tests/directing/test_plan_video.py` 14 过。V2 合成库、回环提供方与实际 Worker，合计 12 次文本请求，含上游 1 次、正常 2 次、四次反例各 2 次和中途失效 1 次。
- 根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --handoff`。浏览器使用受控运行服务，增量两次，媒体无增量。37135、38135 释放，四个本票浏览器目录已清理。pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/ShotStructure.tsx 通过。
- backend 下 uv run pylint app 10.00。隔离 API 初次绑定回环端口被沙箱拒绝，获准后成功。
- 同步待协调。自动审批拒绝在票树合入 codex-s09a-storyboard-planning，理由为可能引入未授权变更。上述证据对应 c3d6e8bdc 加本票，最新集成 8c330ae4b 尚未联验。合并时按集成实码重取 OpenAPI，保留浏览器 images 和 handoff 分支，复验结构任务、接点和分镜恢复。

### 集成复验

e9354eddb 合入 8c330ae4b。保留 handoff、images 各自端口和用例。上述隔离 workload 重取契约，替换 StructureRequest 后与原集成 OpenAPI 深比较一致，临时重生成客户端忽略空行无差异。typecheck、ShotStructure.tsx 的 ESLint 与四份生产模块 pylint --persistent=no 10.00 通过。

在集成树无 .env 的 backend 使用相同锁定环境执行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{handoff,margin,structure,staging}.py tests/directing/test_plan_video.py tests/agent_validation/test_plan_draft.py::test_mixed_action_batches tests/agent_validation/test_plan_draft.py::test_local_correction`，17 过。根目录按上文运行 --handoff，章 a0e9963e、方案 8367415e、镜 76a27a39 修订 5 通过。换 --images 复验章 3772aaa7、方案 04a0c6aa、镜 d7d67855 修订 2 通过。两处浏览器目录与临时客户端已清理。
