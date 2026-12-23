# 17: 改稿后复核解释

**What to build:** 保留原解释和出处，支持逐项或查阅后批量确认，未复核项可以保存但不作有效依据。（S06b 用户故事 26、27、28、29、30、60、62）

**Blocked by:** 14, 16

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。用原稿、移动稿及删除唯一出处的稿件对照检查实收与正式回读。

- [x] 改稿保留原解释、摘录和复核状态，可靠迁移位置不等于确认解释仍成立。逐项确认或查看相关内容后批量确认，未处理项保持待复核。
- [x] 出处不唯一或失效时可重选原句、改为适用的全章说明或主动放弃，不自动改挂同文第一处。
- [x] 待复核解释允许先保存和重开。新任务明确哪些未采用，仅已确认且依据有效的解释可作理解依据，检查时仍可针对待复核解释提出疑问。
- [x] 对已确认解释的异议由作者核对。作者确认越界后才退出采用并保留解释供调整，模型不能直接删除、改写或替作者确认。

## Comments

- 从 949ddecb6 起步，快进到 2febcdfdc。先复现平移保存仍自动确认、未展开即可全部确认、检查实收混合两类解释和报告缺少未采用清单。保留同轮撤销恢复，平移坐标不代替复核。第 14 票的浏览器断言同步采用本票的确认规则。
- Node 24 在根目录执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterExplanationReview.browser.mjs` 通过。真实 Chrome 从项目章节列表打开，16117/17117、独立 SQLite、实际 Worker、本地受控提供方。原稿两条均采用，移动保存重开两条仅供检查，逐条查看后批量确认恢复两条。模型提出异议后业务回读不变，作者确认退出仅影响指定解释。删除唯一出处后单项确认全章说明，实收仅采用该说明，原解释仍可被质疑，重复文本不自动选首处，可转全章。核对请求正文、实收分组、任务回执、保存回执和业务回读。
- 串行将 chapterSourceRevision.browser.mjs 和 chapterRevisionImpact.browser.mjs 临时替换为同组隔离端口运行，均通过，覆盖重选、移除、原稿撤销和独立判断。backend 的 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/test_source_consistency_worker.py tests/agent_validation/test_source_revision.py` 14 项通过。两个改动 Python 文件 pylint 10/10，前端 pnpm 9 typecheck 通过。
