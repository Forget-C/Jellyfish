# 33: 在途操作与停止后提交

**What to build:** 区分未发起与正在执行的关联操作，允许继续写作和暂存，可靠停止该稿分析后可直接创建。（S06b 用户故事 20、31、73、74、75、76）

**Blocked by:** 26, 31

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。使用既有分析及关联检查、修复任务验证章节交接，不验新的分析算法。

- [x] 从未要求分析时可直接创建或保存。按已有成果显示分析原文、更新分析、查看或核对，整章重析与局部补查范围可辨，不让用户选择内部专项。
- [x] 新建前的关联检查与修复按既有规则等待结束或取消。说明具体阻塞操作，无关任务和已终结的拒绝不阻塞普通提交。
- [x] 原文分析排队或运行中允许继续写作、暂存和暂离，关联正式提交暂缓。重开仍可查看进度、等待或选择停止该稿分析后直接创建。
- [x] 取消已发出、正在取消或状态不明时先核实。只有已终止或能可靠阻止继续写入才解除限制，不连带停止正式章节的独立任务。
- [x] 仅已完成且输入仍有效的草稿成果可以随本次提交生效。未完成分析不迁入新章，迟到结果不覆盖创建或保存后的内容。

## Comments

- 基线 359292258。独立工作树和离线 uv 环境，使用独立 SQLite、媒体目录、Chrome、实际 Worker 及本地受控文本提供方。浏览器用例运行方式为 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterStopAnalysis.browser.mjs`。chapterAnalysis.browser.mjs 和 chapterTaskRecovery.browser.mjs 通过 sed 仅将监听端口替换为 16133/17133 后交给 node --input-type=module。
- 先复现提供方收到「林渡走来」后，同稿直接创建仍返回 201。新增创建保护后返回 409，浏览器尚无停止并创建入口。增加入口后在 jellyfish-analysis-6QCYFl 跑通，合入 f88582bfb 后改用返回即暂离，在 jellyfish-analysis-h8NYEQ 复验。任务 4c023fd193934ccb9e463de1eb2c6cc9 运行中续写、返回、刷新、重开，直接提交与发出取消后提交均 409。放行后任务 cancelled，自动创建 ce28c34f-9d89-41f8-9d1b-637841a37a17，公开回读「停稿前继续写。」且无分析成果。停止后继续改动会撤回自动创建意图，创意稿仍需原有确认。
- chapterTaskRecovery.browser.mjs 在 chapter-tasks-OCPi8W 通过，暂停 Worker 后分别核对 13182cd440bb4deda847cc2f2d1a730b 检查、f354194295e94095b23d0ad74b7c8f78 修复排队，页面说明阻塞原因，公开提交返回对应 409。放行后核对实收原文、报告、修复建议、用量、未分析直接创建和正式回读。
- backend 下 `uv run --frozen pytest -q tests/test_chapter_one_shot_tasks.py` 79 通过，2 跳过，未配隔离 MySQL。`uv run --frozen pylint app` 10.00/10。合入后 `pnpm --dir front run typecheck` 通过。
- chapterAnalysis.browser.mjs 首次执行遇到模型能力尚未返回时立即断言按钮已启用，改为 Playwright 等待可点击并核对后续结果。合入后 jellyfish-analysis-8nZb7y 通过，覆盖取消回执丢失后查询、放弃草稿不停止正式分析、运行中编辑和暂存、旧结果只读、整章重新分析和增量选段、有效分析随本次创建保存。未单独模拟取消与状态查询同时永久失联、异端同一时刻提交或 MySQL 行锁竞争。未验新算法。
- 合入后另用 chapterTaskRecovery.browser.mjs 前半段经 node --input-type=module 重跑至修复，将受控结果的「夜里」改为范围外「清晨」。chapter-tasks-zEjBsw 中同稿两次排队均拦截，修复排队时无关稿可直接创建。提供方实收「林渡推开门」，任务 dc66a70cb8da4342aa5fc5bdc6105959 回读 outside_selection。关闭报告后创建 8a32eac3-5ab6-42c8-8561-8ce52d7d1a79 并回读原文未变。
