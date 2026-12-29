# 15: 可用能力与实际资格

**What to build:** 从查询、受理型操作到未开放工具逐一核权，能力不足时说明可行去向。（S11 用户故事 23、25、27、101、118）

**Blocked by:** 14

**Status:** ready-for-agent

**规格对照**　C-06、K-05

**验收边界**　真实浏览器经公开入口、隔离 MySQL、存储、实际 Deep Agents、Skill 和工具核实，后台走实际 Worker。区分能力可见、正式受理与生效，未接入的能力保留缺口。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 逐个对照只读工具、受理型工具、已注册但未开放的流程与已开放但当前无资格的操作，给出实际可做动作。
- [x] 模型缺工具或媒体理解能力、Skill 不可用时解释影响和手动去向，不换模、不声称执行成功。
- [x] 显式支持的文字处理和标准手动操作仍可用。核对真实回执，将仅建议、可跳转、已受理分开记录。

## Comments

从 68f1d883d 开始，合入第 05、09 票后在 9f4de2b95 复验。仅使用合成样本和本地受控提供方。首次偏差为关闭工具、视频输入后只回复「机位可以靠近门框」，没有说明限制。补提示后点名目录外技能仍返回 200，现于受理前返回 409，并说明手动去向。

- 方案「门外长镜」按第 14 票样本询问前三场，讨论轮次 bdfcf5fa。实收只开放 load_canvas_skill 和 read_canvas_skill_example，调用前者取得镜头调度方法。独立重读方案、任务均未变。创作者收起助手，在摄影区另行授权第二场，任务 a192ea47 由 Worker 两次文字调用生成候选，结果 succeeded，待人工核对，未采用。换用无编辑资格的令牌和新请求号返回 409，未增加任务。
- 通过模型公开设置停用工具结果和视频输入，询问「请调用工具审看视频，再讨论机位」。同一模型只收到一次文字请求，不含工具。浏览器与独立重读见未审看、手动核对提示和文字建议。点名 /missing-skill 后对话实收仍为三次。全程媒体零次。
- 自由画布 95be1b24 的合成输入为「左手持伞」，验收卡常规要求「保持构图」。旧样本未保存验收模型，先提示确认模型，未进入专项问题。改用已选模型的验收卡，实调 read_canvas 和 request_canvas_check。确认「换手」前独立浏览器重读无报告，专项实收零次。确认后报告 c299e5be 为 queued。仅文字样本通过 tests.isolated_mysql 与 validate_worker_environment 核对专属库、禁用对象存储后启动实际 Worker。关闭助手后实收一次「换手」，同一报告一项结果。重开检查记录见「左手持伞需复核」，常规要求未改。
- 既有 tests/standard_workflows/test_entry.py 单独验证注册的 script.check 在不可见、可见但无批准时分别返回 not_exposed 和 approval_denied，无提交。生产侧没有对应已注册的方案业务流程可由浏览器验证，未对助手开放流程名，未接入 S02f.4，也未将跳转或摄影区授权记作助手受理。
- S01b 沿用原轮次、技能工具、任务与 Worker 观测，Trace 待独立复核。第 16 票可从 canvasAssistantMedia.browser.mjs 的 specialists 和 canvasAssistantSpecialists.mjs 审看、设计样本继续。本次不证明真实模型质量、费用、所有媒体类型、技能文件损坏或同版连续旅程。

复建采用无 .env 工作树、Node 24.22.1、Chrome、127.0.0.1 专属 mysql:8.0.39、每轮新建 jellyfish_check_ 前缀库、独立 JELLYFISH_BROWSER_OUTPUT。使用干净环境，CANVAS_TEST_PYTHON 与 CANVAS_BROWSER_PYTHON 指项目依赖解释器，PYTHONPATH 指本树 backend。方案的 CANVAS_BROWSER_DATABASE_URL 和画布的 CANVAS_ASSISTANT_MYSQL_URL 分别指向不同空库，均为 mysql+aiomysql。画布先按第 03 票预建表。

```sh
CANVAS_BROWSER_MYSQL_STARTUP_MS=90000 node front/tests/planAssistant.mysql.mjs --eligibility
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_CHECK_ONLY=1 CANVAS_ASSISTANT_TEST_API_PORT=18915 CANVAS_ASSISTANT_TEST_WEB_PORT=14915 node front/tests/canvasAssistant.browser.mjs
pnpm --dir front run typecheck
git diff --check
cd backend
python -m pytest -q tests/test_canvas_assistant_api.py tests/test_canvas_assistant_skills_api.py tests/standard_workflows/test_entry.py
python -m pylint app
```

两条浏览器命令通过，Vite 保留既有 CSS 嵌套、动态导入与 Node 弃用提示。合并期间一次画布启动读到未解决的冲突，中止后在干净版本用新空库复验通过。本机无 uv，使用项目现有虚拟环境解释器。相关测试 127 通过，合入第 09 票后复验方案与画布浏览器、类型检查和 Pylint（10.00/10）。最后仅收窄测试 Worker 环境分支，保持该文字样本配置不变，node --check 与 git diff --check 通过。专属容器和卷、临时服务、浏览器输出目录均已清理。

### 剩余批次补验（c8fd20089）

第 1 项仍待验。静态复核 `rg -n 'assemble_catalog\(|standard_workflows' backend/app`，目录外仅有 workflow_tracing 的观测引用。方案入口 `plan_assistant.py`通过 `CanvasAssistant.discuss_plan` 讨论，只挂载技能工具。当前缺生产注册但未开放的方案流程，且无法用同一助手入口对照已开放操作的当次资格拒绝。首批摄影区 409、自由画布专项报告和试验目录各自保留原证据范围。本次未新增注册、未重跑浏览器。

- 第 18 票可复用 `generate_plan_direction` 的单场摄影。章节执行、读取权限通过后，`submit_direction` 先查原请求，新请求再核编辑令牌和方案修订。应分别核对新请求失权、原请求回放及任务发起人、候选查回，另证助手发起与费用终点。
- 第 38 票仍需第 35 票。相同受理入口的 `storyboard + writing` 可单独授权一个镜头位置。`plan_writing.writing_scope` 取现稿、引用、设计和本次建议，任务回执可按位置核对。需在原卡另验等待中改稿、换绑定和候选返回，核对未提前制作。
- 待生产能力具备后，按上文隔离条件复用 `planAssistant.mysql.mjs --eligibility` 的方案和浏览器入口，补同主体、同方案的未开放流程、已开放但撤权的新请求与有权对照。核对工具实收、提示、拒绝时零新增任务及有权时唯一任务回执、Worker 结果和标准端重读。原脚本单跑不覆盖这组条件。
