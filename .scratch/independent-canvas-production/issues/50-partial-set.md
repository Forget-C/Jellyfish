# 50: 未完整多图结果

**What to build:** 保留上次完整输出和顺序，当前完整单项可另用，坏文件不可用。（S10a 用户故事 76、85、86）

**Blocked by:** 48

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker，使用本地受控提供方。逐卡比对预检、适配后实收、运行回执、实际文件及重开结果。

**规格对照**　F-08

- [ ] 先完整发布一组有序图片，再让下一次只保存部分，含可读单项、损坏项及尚未写完的项。
- [ ] 明确显示本次未完整完成及仍沿用的上一完整输出，原结果位置和下游解析不改变。
- [ ] 仅完整、已独立保存且可读的单项可人工比较、另存或使用，按真实结果位置核实来源。
- [ ] 重开保留整次任务真实终态和单项状态，使用一张图片不使整个任务变为成功，不自动补发。

## Comments

S10a 部分验证。依赖 48 的三图有序发布、依据复核和历史保留已通过同场景复验。沿用已确认边界，浏览器经公开预检、提交、历史另存、保存、文件下载、重开与实际 Worker 对照本地受控提供方实收。首败为第二张 PNG 截至 40 字节仍 succeeded。画布多图现逐张在登记前回读存储，复用已有大小、摘要、格式和解码校验，失败即停，保留之前已登记的位置。内部文件服务增加默认关闭的校验选项，无公开契约或迁移变化。

- 在空 MySQL 8.0.39 临时库上，CANVAS_BROWSER_DATABASE_URL 指该库，CANVAS_TEST_PYTHON 指虚拟环境 Python，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 node front/tests/publicationBasis.browser.mjs。修后两轮通过，增强断言轮画布 5d6f9dc9fb0855d78f18b477fbe1e90b。前三轮视频、三轮图片后，仅第四轮图片截断第二项。实收共 7 次且正文匹配预检。位置 0 下载后 Chrome 解码 640×360，另存并重开核对来源和存储身份，位置 1、2 另存均 422。原任务仍 failed、无结果集，正式三张及顺序不变，卡片明示沿用。保留 Vite CSS 嵌套、动态导入及 Node 弃用警告。
- 下游引用第 3 张的公开 HTTP 用例增加中间失败一轮，核对实收为上次完整第三张的原件，两例通过。旧测试以文字代替图片，改为确定性可解码 PNG，初轮仍有 6 处样本或断言不符、16 处回环监听被沙箱拒绝。
- 未覆盖历史原件登记后再次损坏、第三张正处在写入中断的存储故障（此处是尚未写入）、逐项前端人工比较和全部主题。没有改变单图路径。真实语义、费用、未观测用量未知，不据此签收整票。
- efc3e7241 在合入 56 前，backend 目录运行 pytest -q -k 'not mysql'，选择 tests 下 test_canvas_submission_recovery、test_generation_canvas_{dag,result_connections,lifecycle,post_visual_checks,images}、test_canvas_batch_checks、test_remote_media_task_events、test_task_worker_access、test_approved_canvas_generation 对应 .py 文件，允许合成回环监听后 82 通过，19 未选。另以 JELLYFISH_TEST_MYSQL_URL 指向独立 MySQL 空库，python -m tests.isolated_mysql migrate 后同入口 pytest -q tests/test_generation_canvas_{lifecycle,dag,images}.py -k mysql，16 通过、35 未选、2 条警告。
- pnpm --dir front run typecheck、CardStatusSummary.tsx ESLint 和 git diff --check 通过。backend 运行 uv run pylint app 退出 8，唯一报告为本票未改的 app/services/task_service.py:1433 R0916（9/5），交集成处理。共享接口回归的全量检查留集成阶段。
