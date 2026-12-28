# 39: 已有正文逐卡全文确认

**What to build:** 规则、智能和人工正文统一看全文，逐份保留、编辑后采用或批量确认。（S09b 用户故事 77、79、84、85、86）

**Blocked by:** 34, 38

**Status:** ready-for-agent

**验收边界**　真实浏览器经公开 API、隔离后端、数据库及文件存储使用核定成果，核对前后真实对应、输入、历史与使用关系。交付零模型和媒体生成请求，供应商制作实收另验。

**规格对照**　F-07、G-03、G-04

- [ ] 规则、智能和人工既有正文分别收到长短不同的新稿，统一比较整份当前正文、候选、原因、设计和预览。
- [ ] 逐卡保留、采用、编辑候选后采用及批量确认选中整份均可完成，不按作者或改动量分流，不自动拼接句子。
- [ ] 拒绝、取消或新稿缺失保留旧正文及引用。采用后实际内容与确认结果相符，不暗中补回已替换的旧要求。
- [ ] 重开核对未选卡、参数、历史和成果不变。确认只作用于画布，不另调模型判断人工改写或自动重写方案。

## Comments

- 基点 375705148，合入 46 的 cb30e8e61。首次用手写试验卡与两份核定稿运行，等待「保留当前全文」5 秒超时。原先仅列空白卡。复用 S03 TextComparison、38 的位置及引用检查、46 的完整片段判断，在双修订下整批确认并记录保留决定。首次人工样本方案 2fc382a2、画布 891f1c1d 修订 7 通过。联验准备时混用模型的后段未展示规则稿，改取实际可见的前段规则稿，仅放入对应卡。
- 每轮全新 MySQL 8.0.39、文件目录、后端、Worker 和真实浏览器。执行 `bash /private/tmp/s09b39.sh front/tests/planShot.browser.mjs --replace-prompt`（37539/38539）。章 2fba0679、方案 401c91d2 修订 5 首交，镜头卡 942eb476，画布 032053ad。准备任务 2，受控分析 1、智能编写请求 2、媒体 0。界面取得前段按设计编写全文与图片智能候选「桌左青年，柔光」，通过公开接口保存，后段与试验卡采用人工稿。方案修订 10，取消后独立会话核对无变化。批量确认一次至画布修订 7，图片 15eb491d 采用「晨光」、后段 7a8c2564 编辑后采用「翻窗后落地」、试验卡 3eda073e 保留「手写晨光」，前段规则稿收到短稿未选。核对完整文档、绑定、参数、空运行历史、原件 af20c15f 和 1d8d39f7 各三处使用及方案未改。过期重试 409、空白编辑 422、重复选卡 409，独立会话重开核对实际卡片，通过。
- 同脚本 `--fill-prompt`（37538/38538）回归通过，方案 fbd5e92c、画布 6684b1a0，准备任务及分析各 1，媒体 0。两轮交付与确认后任务和受控请求均无增量。未接真实模型或媒体制作，未观测用量未知。未单验已有运行成果、只读账号、窄屏和全工作台套件。多重指向、动态输入、指令或不匹配的引用需单独核对，不经正文确认重配。
- 从本树 FastAPI TestClient 导出 OpenAPI，仅新增 replace-prompts 及四个模型，扩展 PromptFillTarget。执行 `pnpm --dir front run openapi:gen`，合入 46 后重新导出，临时目录再生成核对 1170 个 TS 文件除尾空行外一致。`pnpm --dir front run typecheck`、PlanDesignComparison 的 ESLint（修正非严格等号）、`git diff --check` 通过。后端 `uv run --frozen pytest -q tests/test_generation_canvas_api.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_video.py tests/test_generation_canvas_reference_save.py tests/test_generation_canvas_saved_media.py -k 'not mysql'` 198 项通过、排除 9 项，`uv run --frozen pylint app` 10.00。保留既有 Vite、Node 警告。
