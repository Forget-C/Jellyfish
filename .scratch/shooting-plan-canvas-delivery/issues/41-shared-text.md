# 41: 动态文字只更新选定范围

**What to build:** 只更新第 2 场时保持第 1 场展开值，不能隔离则等待扩围授权或取消。（S09b 用户故事 15、77、80、87、88、89、90）

**Blocked by:** 34, 40

**Status:** ready-for-agent

**验收边界**　真实浏览器经公开 API、隔离后端、数据库及文件存储使用核定成果，核对前后真实对应、输入、历史与使用关系。交付零模型和媒体生成请求，供应商制作实收另验。

**规格对照**　G-06、G-07

- [ ] 两场动态引用「走廊冷白光」，将方案改为暖黄光并只批准第 2 场，预览两场展开前后的有效内容和作用范围。
- [ ] 用适用范围或局部例外保留第 1 场实际输入，仅第 2 场按批准决定变化。动态文字以当前画布展开，不直接追随方案。
- [ ] 再试只作用于未交付场次、指定镜头和全部适用处，既有局部决定未变化时不重复提醒。
- [ ] 无法隔离时先展示所有额外影响。取消不改共享来源，明确扩围后仅按新范围处理，不借共享文字替换已有正文。

## Comments

- 基点 d718f71ae，快进 72ed2e97c，实施 0c4663042，61f80d2aa 合入 96a6ed18b。首次准备重开编辑权前写方案返回 409，补齐正常取得和释放编辑权。真实浏览器首败为找不到「动态文字范围」，补齐范围后加强断言又发现预览只展示引用片段。改用画布编译器对照整句。动态局部值保存在画布，按正式镜头和专业生效，共同来源、普通正文、卡片、固定依据均不改写。
- `bash /private/tmp/s09b41.sh front/tests/deliveryScope.browser.mjs --dynamic` 通过。39741/39841，独立 MySQL 8.0.39 库后缀 5a4b03364e、文件目录、后端、Worker、受控端、真实 Chrome。合成章 a8c7aa3c，人工方案 f38a45b2 修订 21，依据 a9e93bab，画布 395fa1c8 首交修订 1，镜卡 a46381d6 和 653e6f1f。样本修订 2 的 light0、light1 均展开为「原文。走廊冷白光」。方案修订 22 改暖黄光后独立编译仍为原值。预览两场全文并只选第 2 场，回执修订 3 仅 e11a1c68，独立会话核实第 1 场不变，第 2 场「原文。走廊暖黄光」。
- 选第 7 场提示额外第 8 场，取消后整份画布不变，过期修订、漏报跨场返回 409，空镜头集返回 422。明确扩围至 7、8 场后修订 4 仅 70e5e54f。仅未交付场次修订 5 只更新第 9 场 356fec8e。指定第 1 镜 06b6197b 至修订 6，全部适用处同值时不能重复采用。方案再改柔光后全部采用至修订 7，独立会话核实两处实际编译全文、双方修订、原卡与对应、空运行历史及文件 b0ecbc78 使用。样本分析 1 次、媒体 0，交付及范围操作前后任务与受控文字、分析、专业、媒体、视频提交均无增量。未调用真实模型或制作媒体，未观测用量未知。
- 隔离 FastAPI TestClient 导出 OpenAPI 并执行 `pnpm --dir front run openapi:gen`，对比集成只新增 dynamic 和 apply-dynamic、相关类型及 CanvasDocument 可选字段。合入后 typecheck、三处 TSX ESLint、`uv run pylint app`（10.00）、git diff --check 通过。编译器变更后 `.venv/bin/python -m pytest -q tests/test_generation_canvas_compiler.py tests/test_generation_canvas_api.py tests/test_generation_canvas_input_preparation.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_saved_media.py -k 'not mysql'` 120 通过、4 排除。保留既有 Vite CSS 嵌套、动态导入和 Node 弃用提示。
- 另以本票脚本指定本轮专用文件目录运行 `front/tests/designChanges.browser.mjs`，独立 MySQL 后缀 e473f2c832、19332/18332、画布 2f2dc712，原有动态更新、暂缓、保留和预检通过。未另验真实在途历史、多主题窄屏、完整工作台套件、未交付镜头补入后实际运行或大规模动态引用性能。后续范围按确认时已有的方案镜头固定，不自动推广至之后新建的镜头。
