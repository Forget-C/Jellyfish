# 26: 异常处置与修复授权

**What to build:** 逐项选择处理方式，歧义先澄清，只有明确选中且意图齐备的正文异常进入修复。（S06b 用户故事 32、33、34、35、36、56）

**Blocked by:** 13, 25

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。难以穷举的定位和范围另用合成原文调用实际业务契约做无模型补验。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。按实际选段和处理意见对照检查报告、修复请求与提供方实收。

- [x] 正文问题可分别标为异常需修复、正常无需处理、正常需解释、暂不确定。正常项、跳过项、未选问题和解释问题不能混入正文改写目标。
- [x] 有多种合理解释时，先选有依据的候选或填写明确意见。没有充分候选时允许直接说明或跳过，没有有效目标不能发起修复。
- [x] 发起时固定完整正文、适用解释及复核依据、检查规则、选中问题、准确位置和意见。全文仅提供上下文，改写限于明确获准的实际选段。
- [x] 发起前依据已变时要求重查。修复期间沿用相关原文的只读保护，其他窗口改变依据也不改变已受理任务的输入和归属。
- [x] 用同文不同位置及跨未选间隔样本核对实际改写范围，意见不能扩展授权。修复不代改解释，检查、修复及其意见和结果可分别查阅。

## Comments

- 基线 db5978c22，合入 66704d20b、354d16484。Chrome 首次混选“正常，无需处理”使生成按钮禁用，改为主动加入解释才改变依据。切换解释为修复时曾误用“保留方向不明”，现分开暂存，切回仍能找回。公开接口曾将误标正文的 explanation_scope 问题以 201 受理，现返回 422。
- 根目录 Node 24 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterRepairDecisions.browser.mjs`。从真实项目章节入口进入编辑，隔离 16126/17126、SQLite、实际 Worker、本地受控提供方。报告含七项，仅提交“她先走。”和“另一侧。”，分别选“姐姐”和手填车尾意见。核对检查与修复独立回执、全文、解释、规则与复核摘要、实际实收两次、原稿和修复稿、返回报告的处理意见。无目标禁用，未澄清不调用，空目标及空意见 422，正文变化 409，主动加入正常表述确认后须重新检查。
- 暂停 Worker 后受理修复，原文只读。另一窗口通过公开接口保存新正文再恢复执行，实收及结果仍对应原正文和原章节，正式回读保留另窗更新和原解释。未调用真实模型，未另验新建入口，整稿应用交 27。
- backend 执行 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_selection_scope.py tests/test_source_consistency_worker.py tests/test_chapter_one_shot_tasks.py -k 'not test_chapter_one_shot_tasks or consistency_and_optimization'`，18 项通过，含同文不同位置、未选间隔与越界意见。执行 `uv run pylint app` 得 10/10。front 下 `corepack pnpm run typecheck` 通过。
