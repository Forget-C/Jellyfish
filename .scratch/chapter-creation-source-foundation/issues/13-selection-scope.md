# 13: 选段读写授权

**What to build:** 分开核对可读上下文与可改原句，半个单元、相邻、重叠及不连续选择均按实际范围授权。（S06b 用户故事 38、41、51、53、55、56）

**Blocked by:** 10

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。难以穷举的定位和范围另用合成原文调用实际业务契约做无模型补验。用原文选区及已有修复入口验证实际限制，无模型补验覆盖边界组合。

- [x] 在一个单元内仅授权半句，分别核对显示前后文、可读取资料和允许改动的原句。传入全文作上下文不授予全文修改权。
- [x] 相邻或交叠的选段按实际并集处理。首尾插入、边界删除、标点与换行改写分别验证合法和越界情形，不得抹去未选文字。
- [x] 授权两端而跳过中段，跨越间隔删除或替换不能因首尾已选而通过。多处同文不能把其他位置当作获准位置。
- [x] 无法可靠确认安全范围时阻止应用，说明具体疑问。需要额外查阅或扩大处理范围时核对权限和明确授权，处理意见本身不扩大范围。

## Comments

- 基线 97cfb2d52，合入 b2390323a 复验。真实 Chrome 首次向公开修复入口提交「哈哈哈」中的「哈哈」得到 201。改由 10 的定位契约核对重叠同文，受理前返回 422，指出所选问题匹配多处，未增加提供方调用。找不到及空摘录另有具体原因。现有摘录没有明确位置时不默认选第一处，需重新检查。
- 根目录 Node 24 运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterSelectionScope.browser.mjs` 通过。使用 16113/17113、独立 SQLite、实际 Worker 与本机受控提供方。从项目章节入口选「坏灯亮着」确认解释，检查报告只勾这半句。检查与修复均收到本章全文及解释，未收到同项目另一章的合成资料。处理意见要求查其他章并改写「她沉默」，修复实收仅授权半句，全文对照保留前后文与越界改写，无应用入口，编辑器与正式回读未变。共两次调用，不提供额外资料或扩大权限的自动通道。
- backend 下 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_{selection_scope,source_locations}.py tests/test_source_consistency_worker.py tests/test_chapter_one_shot_tasks.py -k 'not test_chapter_one_shot_tasks or consistency_and_optimization'` 20 项通过。无模型补验覆盖单段、相邻、重叠、首尾插入与删除、标点换行、跳过中间文字、移动逗号、重复原句及定位失败。尝试只核对间隔文本时移动逗号误放行，保留按实际差异逐项核对后通过。前端 pnpm 9 typecheck 通过。
- backend 下 `uv run pylint app` 10/10。
