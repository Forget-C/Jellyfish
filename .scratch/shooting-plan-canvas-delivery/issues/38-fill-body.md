# 38: 空白卡主动补入正文

**What to build:** 唯一已采用正文获准后填空，多个候选、主动清空或期间新增内容先核对。（S09b 用户故事 34、35、72、84、85）

**Blocked by:** 27, 29

**Status:** ready-for-agent

**验收边界**　真实浏览器经公开 API、隔离后端、数据库及文件存储使用核定成果，核对前后真实对应、输入、历史与使用关系。交付零模型和媒体生成请求，供应商制作实收另验。

**规格对照**　B-06、E-04、G-03

- [ ] 给已交付但缺正文的图片与视频位置分别补入唯一的已采用稿，明确授权且目标仍为空时可填入并重开查看。
- [ ] 多个候选先选择，未采用或仍缺正文不写占位。主动清空、已解除引用与从未填入分别核对。
- [ ] 预览时为空、应用前出现新手写内容，禁止按旧预览覆盖，保留双方可供对照的内容。
- [ ] 仅填写选定位置，按实际素材核实代号、用途和顺序，不重建卡片、重跑上游或改动其他正文。

## Comments

- 基点 4177382ae，快进 daddd0578。首败为保存两份人工稿后，查看设计差异 5 秒仍无「补入正文」。补齐双修订预览、逐卡授权与原件复核。加入手写冲突对照用例时，旧画布拒写但界面看不到「手写晨光」，已改为重读并展示双方内容。记录主动清空和解除引用，缺稿不建占位。
- 每轮新建隔离 MySQL 8.0.39、后端、文件目录、Worker 和浏览器。执行 `bash /private/tmp/s09b38.sh front/tests/planShot.browser.mjs --fill-prompt`（37538/38538）。章 22df5b62、方案 8428ad3d 修订 5 首交，镜头卡 f635620d，画布 fa360fc7 修订 1。公开接口保存人工稿至方案修订 7，同位置增加试验卡 d10435a3。预览后手写，旧预览返回 409，浏览器对照双方全文，独立会话重读未变。重新核对后只补入起始图 90cb6815 和后段视频 55cfd2c3，回执修订 4、5，原件 0cca1f0c、d049cab8 各有三处使用，含图片输入和视频普通参考。逐卡核对未选卡、绑定顺序、空运行历史。第二会话重开实际卡片确认正文。重开会触发自动保存，重读最新修订后清空视频正文、解除图片引用，界面分别提示核对，强行补入返回 409。
- 同脚本 `--deliver-text`（37527/38527）首交回归通过，方案 2c5f5264、画布 126ddaef。两轮准备后任务 1、受控分析 1、媒体 0，操作后任务和受控请求均无增量。未发起真实模型或媒体制作，未观测用量未知。未覆盖旧数据缺失决定的回溯、真实供应商实收和多种主题。仅能识别保存记录建立后发生的清空或解除。
- 本树隔离 FastAPI TestClient 导出 OpenAPI，仅新增 fill-prompt 与六个响应及数据模型。`pnpm --dir front run openapi:gen` 后清理无关空行。前端 typecheck、PlanDesignComparison 的 ESLint、git diff --check 通过。后端 `.venv/bin/python -m pytest -q tests/test_generation_canvas_api.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_video.py tests/test_generation_canvas_reference_save.py tests/test_generation_canvas_saved_media.py -k 'not mysql'` 通过 198、排除 9。修复预览分支的绑定静态检查后 `uv run pylint app` 10.00。保留既有 Vite 和 Node 警告。
