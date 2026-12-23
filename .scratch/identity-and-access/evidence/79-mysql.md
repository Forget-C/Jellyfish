# 79 修复后迁移与执行复验

在 `9165ed1d793578b2ada903ac88ad8b016a1c4fbb` 复验通过。独占 MySQL 8.0.39 READ COMMITTED、临时 MinIO 和本地受控提供方，两个容器仅监听回环，测试后已清理。使用 `uv run --no-sync`，未更改工作树或依赖。

- **正式升级和恢复。** 空库通过 `tests.isolated_mysql migrate` 升至 `69ad3f92bc11`，再执行两轮迁移和初始化，设置 1 条、模板 4 条、任务 0 条。用 `git archive 41aedcb49 backend` 的旧代码建库至 `ea8a7c8ad015`，合成项目、章节、排队任务及自定义超时 93。停写并用 mysqldump 单事务备份，SHA-256 为 `dc88479456087979a95937f9b618221b0096bbfa7c0269a14569130cbd5099eb`。未确认原单用户时拒绝迁移。执行 `python -m app.scripts.migrate_database --confirm-single-user` 后两轮初始化及迁移，按旧列清单比较 82 表 8 行，原值全部一致。旧任务标为历史记录，归属 default/admin。另把备份恢复至空库，以匹配旧版迁移入口重读版本、正文和 82 表原列，全部一致。这是针对改动的缩小样本，70 的完整异常验证另计。
- **旧视频。** 另从 `a9d237cc18e1` 合成已有成功视频节点、空当前输出和原文件记录，沿正式入口经本次修订的 `54af873a1f02` 升至最终头并初始化，核实当前指针为 c / video1 / rs，原键 old/clip.mp4 未变，归属 default/admin。首次合成误把 card_types 映射写作数组，在后续历史迁移 c8a7d2264f23 停止。弃用该临时库，在新空库按旧版正确映射重做通过。未测试损坏映射的自动修复。
- **共享 MySQL。** 三个分别正式迁移的专用库通过 `python -m tests.isolated_mysql pytest` 运行。结构与并发组 test_task_mysql、test_chapter_save_mysql 共 9 项通过，含同号重建后旧保存先到。test_task_worker_access 和获批组两 Worker 并发最多执行一次共 18 项通过。test_identity_correction_checks_each_round 和 test_mysql_task_subscribers_resume_while_worker_is_running 共 7 项通过，含各自 SQLite 参数。三组共 34 项，1 条 Alembic 旧路径配置警告。
- **隔离补验。** 按既有测试夹具执行 test_lab_execution_access、test_automatic_approval、test_canvas_assistant_skills_api、test_generation_canvas_video_recovery 共 22 项通过，2 条同类警告。test_agent_tool_access、directing/test_access、directing/test_chapter_task_migration 共 31 项通过，覆盖授权回调、复核重试、预演修正和导演任务。合计 87 项通过，与全量及 70～73 局部重叠，不作新增累计。未验证真实多账号、实际部署、真实模型或 S06d。
