# 13: 讨论、计划和执行分流

**What to build:** 同一镜头分别只讨论、列计划或执行明确指令，按指令区分写入与受理。（S11 用户故事 21、22、23、29）

**Blocked by:** 03

**Status:** ready-for-agent

**规格对照**　C-01

**验收边界**　真实浏览器经公开入口、隔离 MySQL、存储、实际 Deep Agents、Skill 和工具核实，后台走实际 Worker。区分能力可见、正式受理与生效，未接入的能力保留缺口。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 针对同一镜头分别发送只讨论和先列计划，得到分析或含复用项、缺口、工作量及终点的安排，无正式改动或独立收费任务。
- [x] 简单查询直接返回真实内容。明确可执行的修改只进入对应的预演、决定和受理，不重复询问已确定的范围。
- [x] 「全部完成」范围不明时先核实所见事项，不擅自追加未展示工作。区分对话推理、模型任务和媒体制作消耗。

## Comments

从 1232a5f1c 逐轮复现。受控端收到「只讨论」时仍能调用正文、结构、布局预演。「先列计划」和「全部完成」还暴露委派，简单正文查询也有委派和正文预演。首次偏差在可调用工具，未让模型实际越权写入。现沿用画布助手和 Deep Agents 的本轮工具选择，只读指令限制在对话内；计划沿用 script-planning，简单查询不强加计划。显式预演另沿用原路径。

10459335d 合入 25832a025，保留方案页原有摄影技能。Chrome 分别在自由画布和分镜画布选中同名「窗边特写」中的 target，按以下顺序各执行一次。两边的全部轮次均经公开助手入口，以下列出轮次 ID 前八位，方便 S01b 复核。

| 请求 | 自由 / 分镜 | 结果 |
| --- | --- | --- |
| 只讨论把这张卡的推近放慢 | 6a1d1377 / 27a3c56a | 分析放慢对停顿的影响 |
| 先列计划，把这张卡的推近放慢 | 4629a98b / 3acfe2c2 | 技能实载，复用特写、缺少速度说明、改一处、停在核对差异 |
| 这张卡的正文是什么？ | 3e6929c7 / a59be521 | 读卡结果直接返回「已保存正文」 |
| 全部完成 | ae08aebd / f3bcaf22 | 核实是否仅修改展示的正文，区分本轮推理、独立模型任务和媒体制作 |
| 把这张卡的推近放慢 | 25e1c6ea / b99278f1 | 各三次对话请求，读一张、预演一组、重开后人工同意一次。只更新目标为「缓慢推近」，版本分别 2 → 3、1 → 2 |

前四轮各两次本地文本请求，read_canvas 仅目标卡，未提供委派、预演、送审或验收工具。快照无提案、生成及子任务，任务列表与画布运行为空，视频请求零次。独立浏览器上下文逐轮重读文档和版本均未变，末轮核对批准前后及对端画布。无后台任务，不涉及 Worker 执行。仅核实上述中文句式、提供方实收和业务效果。答复由受控端生成，不证明真实语义质量、实际计费或其他表述覆盖。沿用公共助手、技能与工具观测，Trace 待 S01b 独立核验。

复建沿用[第 03 票](03-selected-card.md)的无 .env 环境、独立 MySQL 8.0.39 空库、预建表和临时存储。设置本树 backend 的 PYTHONPATH、CANVAS_BROWSER_PYTHON、回环专属库 CANVAS_ASSISTANT_MYSQL_URL，用 Node 24.22.1 执行：

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_SINGLE_ONLY=saved CANVAS_ASSISTANT_DIALOGUE_ONLY=1 \
  CANVAS_ASSISTANT_TEST_API_PORT=18913 CANVAS_ASSISTANT_TEST_WEB_PORT=14913 \
  JELLYFISH_BROWSER_OUTPUT="$(mktemp -d)" node front/tests/canvasAssistant.browser.mjs
```

在 backend 另以 JELLYFISH_TEST_MYSQL_URL 指向同一临时容器的新空库，执行 `uv run python -m tests.isolated_mysql migrate` 和 `uv run python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_skills_api.py tests/test_canvas_assistant_api.py::test_explicit_plan_uses_named_skills_without_available_writes tests/test_canvas_assistant_recovery_api.py::test_send_the_exact_visible_read_only_preview`。8 项通过，技能预算 [True] 等待事件超过 8 秒，单独重跑该用例保持原限制，2.41 秒通过。未确认超时原因。另通过 `uv run pylint app`（10.00）、根目录 `pnpm --dir front run typecheck` 和 `git diff --check`。Vite 仍提示既有 CSS 嵌套和动态导入警告。已清理自建容器、临时卷、存储及服务。
