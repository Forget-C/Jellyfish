# 49: 按片段编写视频提示词

**What to build:** 按声画时序和余量编写，后段不重复前段，独立保存每份正文。（S09a 用户故事 101、104、110、111）

**Blocked by:** 05, 34

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　G-01、G-02

- [ ] 按计划使用范围、动作顺序、运镜、节奏、对白及声音关系为两段分别编写正文，不机械复制整套专业阐述。
- [ ] 前段完成三声敲击，余量只保持未转身状态。第二段从第三声后转身，不重播前段、漏声或多加事件。
- [ ] 核对明确覆盖、先后、停顿、跨段声画和已知能力限制，必要条件不足能定位具体段，未受影响的段仍可保存。
- [ ] 各段正文与依据独立重读，时长相近或同镜不会合并位置。按设计编写不调用模型或制作媒体。

## Comments

### 49 分段正文首轮，待合入 48 复验

05 已有镜头摄影决定，34 已有连续使用范围、次数与余量。本票起点 e0365259d，复用 48 的 e6759616f 保存契约和 fda7b7457 公共编写函数，无新增迁移或接口。与 38、48 共有浏览器入口，合并时保留各自参数、端口和导航等待。票树同步集成分支的快进命令被自动审核拒绝，交合并代理复验。下列四项未签收。

1. 49.1 浏览器 --video-prompt 在 34 样本补两端状态和分段动作、停顿、对白。首次导航 15 秒超时，改 60 秒后缺本镜起始状态，补两端输入后保存安排成功，下一处失败为未找到视频提示词正文。新增按段编写，待联验。
2. 49.2 对照 0–7 秒门前举手、缓推敲门三声、每声间停一秒、余量一秒保持未转身，7–12 秒接续第三声后转身，后段不重放。待联验。
3. 49.3 先留后段动作空白，检查仅前段可写。补齐后去掉后段声音检查提示，再编辑保存。按已保存规划沿用模型模式和时长检查，模型变更需重核。覆盖和次序只核对明确字面，未验语义，未知提示词长度限制仍未知。
4. 49.4 公开 PUT 回执、独立 GET、桌面和 375px 重开、调用计数待联验。无模型 V1 同镜两段各五秒，覆盖用途、位置、拍法与空白正文反例。首次 tests/agent_validation/test_plan_margin.py 为 1 过 1 败，旧契约拒绝 write_prompt 返回 422。typecheck 首轮缺 designPrompt、position_prompts、write_prompt 和关联参数类型。组件 ESLint 和浏览器脚本语法通过。

无 .env 票树使用 Node 24.22.1、pnpm 10.34.10，根目录 pnpm --dir front install --offline --frozen-lockfile，backend 下 uv sync --offline --frozen 和 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_margin.py。根目录确认 37149、38149 空闲后运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --video-prompt`、`pnpm --dir front run typecheck`、`pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{VideoPrompt,SegmentEditor,ShotVideo}.tsx`。已清理三次浏览器临时目录及进程。真实费用、效果、阶段视频正向对照未验，用量未知。本票无共享基础设施改动，未跑全量和 MySQL。

### 集成复验

合入 34927c75b 后依赖齐备，backend 使用票树 Python -m pytest --noconftest -q tests/agent_validation/test_plan_margin.py 2 过，pnpm --dir front run typecheck 过。保留 mixed、still、videoPrompt，Node 24 指定 CANVAS_TEST_PYTHON 为票树 Python，node front/tests/planShot.browser.mjs --video-prompt 通过。章 23eb4980、方案 45594702、镜 2e0f0e7b 修订 6，分段编辑、保存、独立读取、桌面与窄屏重开均通过，无额外调用，既有 Vite 警告。
