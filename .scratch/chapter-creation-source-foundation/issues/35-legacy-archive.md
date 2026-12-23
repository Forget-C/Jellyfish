# 35: 旧章首次改稿留底

**What to build:** 无记录的旧章仅在首次正式修改时保留原有内容，再记录新内容，不从旧任务或画布补造历史。（S06b 用户故事 77、78、79、85）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。用没有历史记录但有实际内容的合成旧章核对首次正式修改前后。自动分析经实际 Worker 和本地受控提供方核实。

- [x] 打开、编辑预览、无变化保存或仅自动分析均不补历史。读取既有数据不改项目归属、不批量初始化旧章节。
- [x] 第一次正式实质修改成功时，先留存该次修改前真实存在的完整内容，再记录新内容。公开历史能分别找到和读取两条记录。
- [x] 原文、精简稿、解释、实际留存的理解与人工决定按当时状态保留，旧摘要不变，不据旧任务、场次、画布或方案反推历史判断。
- [x] 首次修改被拒或失败不留下虚假初始记录。再成功提交只保留一次原稿，后续实质保存只追加相应新内容。

## Comments

- 基线 11715bd75。后端执行 `.venv/bin/python -m pytest -q tests/test_chapter_history_api.py -k legacy`，无查证摘要的人工身份在同标题保存后意外产生 2 条历史。仅在原文或理解变化时重建查证摘要后，历史 API 文件 27 项通过。另运行同目录 test_chapter_one_shot_tasks.py，79 项通过，2 项 MySQL 跳过。uv run pylint app 10/10，front 内 corepack pnpm run typecheck 通过。
- 根目录执行 `CANVAS_TEST_PYTHON=$PWD/backend/.venv/bin/python node front/tests/chapterLegacyArchive.browser.mjs` 通过。隔离 SQLite 与 Chrome（16135/17135），从项目列表打开「旧渡口」，编辑、预演、同值 PATCH、过期依据 409、不存在的恢复记录 404 后，公开回读原章未变，历史为空。首次改名后 2 条，后续改名后 3 条，逐条核对原文、精简稿、解释、身份、人工决定及前两条记录不变，项目归属和旧摘要保持原值。
- 第二旧章「旧雨夜」仍无历史。实际 Worker 完成自动分析，本地受控提供方实收合成原文 1 次，未正式保存时仍无历史。主动保存后从历史读到无理解的原稿和带分析的新稿，均无人工决定。正式章节的空解释为 null，历史返回空列表，按无解释核对。
- 43 可复用 tests.legacy_chapters.legacy_chapters(project_id) 在独立数据库放入合成旧章。未注入数据库故障，未构造旧场次、画布或方案，未执行 MySQL 并发。全程无真实模型、媒体或业务数据。
- 合入集成 583329530 后重跑上述浏览器用例通过。后端执行 `.venv/bin/python -m pytest -q tests/test_chapter_history_api.py tests/test_chapter_one_shot_tasks.py`，106 项通过，2 项 MySQL 跳过。
