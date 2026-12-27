# 52: 动态文字与展开预览

**What to build:** 核对展开位置、明确重复、参数和长度，超限不静默截断关键要求。（S09a 用户故事 105、111、113、114、115）

**Blocked by:** 50

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　G-03、G-04

- [ ] 分别查看采用时依据、存下的正文、显式动态引用及当前展开全文，只在指定位置展开，显示待解析项、具体来源、参数和长度。
- [ ] 共同文字与固定转述并存时指出确定重复，保留有意强调和同源多处有效使用，不把已取消的旧要求再拼回。
- [ ] 按展开结果核对次序、覆盖和模型限制。优先处理无关或确认重复内容，仍超限时交人处理，不截断关键对白、动作或人工要求。
- [ ] 预览与取消不覆盖已采用正文，无法提交的技术问题与等待素材、需核对冲突分列，无自动智能改写。

## Comments

### 52 动态文字核对

直接依赖 50 在 380883617 已提供按位置保存、历史依据与素材校验。按故事 105、111、113–115 和 G-03、G-04，沿用已确认的真实浏览器、公开 API 和无模型 V1 边界。未改变 API 或迁移。同步 5d400405f 时合并两个浏览器开关和端口，同步 5763a2990 保留 51 的等待素材与制作状态。

1. 52.1 首败为首段找不到展开预览。复验章 8ec77ed3 修订 6，桌面和 375px 重开、独立 GET 与 PUT 回执核对通过。图片和视频共用预览。沿用 write_prompt.text 文本，示例为开头{{设计:["camera","mill"]}}，结尾。显式标记内为当前镜的 ShotDesign.source，逐处单次展开，来源限有 text 的适用设计及有效本镜例外，不从 basis 补值。参数按当前位置显示，未定图片模型保留待定。
2. 52.2 首败为无重复提醒。复验章 95f97797 修订 6，固定行与同源两处引用并存，默认保留强调。只在固定整行去首尾空白后与展开来源完全一致时提供逐行移除，非整行及语义转述仍需人工核对。
3. 52.3 首败为无手填上限。章 349686b4、方案 087a9e2e、镜 0dca1bfe 修订 6 验证移除重复后仍超 10 字符，保留两处动态引用、强调及完整对白，按展开结果复用字面覆盖与次序检查。当前能力资料无模型提示词字符上限，只提供临时手填正整数，按 Unicode 码点计数。真实供应商限制和转换待联验。
4. 52.4 无效旧场来源标为技术问题，设计冲突及 51 的素材状态单列。取消恢复原文，独立 GET 不变。合成准备后受控模型、媒体计数、任务与画布无增量。未验真实语义、费用，未观测用量未知。未跑 MySQL、全量及阶段视频正对照。

复建用无 .env 的票树，Node 25.9.0、pnpm 10.34.10、Python 3.12.7。backend 下 uv sync --offline --frozen 后 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 一过，覆盖实际位置与素材写入，展开由浏览器验证。根目录 pnpm --dir front install --offline --frozen-lockfile，核空闲端口 37252、38252 后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --dynamic。最终合成章 12b75bd2、方案 4895496f、镜 6faec935 修订 7，双段视频首段插入本场摄影，重开后补验 0 上限报错，修改摄影方向为从侧面跟拍，预览更新且两段原正文和采用依据不变。另用 37155、38155 同命令换 --edit-prompt 验图片、视频取消和撤销，章 df16f25e 修订 12 通过。既有 Vite 与 Node 警告。pnpm --dir front run typecheck 及 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptPreview,ShotStill,VideoPrompt}.tsx src/pages/aiStudio/chapter/components/expandPrompt.ts 通过，初次 ESLint 宽松比较已修。回环进程结束，八个自建合成浏览器目录已清理。
