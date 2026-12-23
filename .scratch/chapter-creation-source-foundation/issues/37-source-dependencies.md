# 37: 正式来源与关联保护

**What to build:** 分开当前理解与可跨章使用的已保存资料，正式变更与必要来源维护共同生效，既有使用方保持原依据。（S06b 用户故事 29、64、80、81、90、95）

**Blocked by:** 15, 36

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。限已有内容及给定来源关系，不引入图谱写入、跨章调度或实际跨章发布。

- [ ] 同一章给定最近正式保存的资料和更新后的当前理解。核对本章可用范围与跨章可用范围，其他章节只能使用最近正式保存且仍有效的对应资料。
- [x] 仅保存在本机、尚未正式保存的自动分析或已失去依据的内容不能作为新正式来源。只影响实际依赖项，保留仍有独立支持的判断。
- [x] 显式保存导致既有正式来源变化时，必要的依据维护和正式内容共同成功或失败。失败后回读两者均保持原状，不留下孤立的来源变更。
- [ ] 可选的项目资料更新另需明确选择。改稿和历史恢复不替换已有剧本使用方、拍摄方案、画布及文件，列明留待 S04b 的实际联验。

## Comments

- 基线 671f41bbf，快进至 1116fdf15。先扩展公开接口测试 test_source_summary_groups_features_by_anchor，改动前句「林渡戴面具。」后，后句别名「医生」也退出身份索引，最新保存记录丢失仍有独立依据的特征（KeyError: features）。别名改按所在句核对，保留未改动的第二处依据，第一处仍待复核。
- Node 24 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterFormalSource.browser.mjs`。修正代理路径监听后通过。真实 Chrome 从项目章节列表进入，16137/17137、隔离 SQLite、实际 Worker、本地提供方实收完整合成正文一次。当前理解已有两处特征，历史未改。显式保存后正式索引包含两处。本机改稿不改历史，错误摘录触发 422，当前章及全历史回读完全不变。有效 PATCH 仅留下第二处索引，旧记录保持原样。通过公开恢复保存后重读两处索引，已有画布文档保持不变。
- backend 执行 `.venv/bin/python -m pytest -q -rs tests/test_chapter_one_shot_tasks.py tests/test_chapter_history_api.py tests/agent_validation/test_source_revision.py`，112 通过，2 项未配置隔离 MySQL 跳过。快进后复验历史接口及上述特征回归 28 通过。uv run pylint app 10/10，front 的 corepack pnpm run typecheck 通过。
- 范围限当前理解、最近正式记录及其中有效的身份索引。失败验证为真实业务校验拒绝，未注入写盘故障。跨章读取与发布、来源独立撤回、选择更新项目资料留待 S04b，正式剧本使用方及文件联验尚缺，未将只读历史当作实际跨章使用证明。
