# 10: 按范围采用并隔离草稿

**What to build:** 创作者能按独立成立的范围取得已验证成果，未完成的关系和草稿内容不会误写入当前正式章节。（S02b 用户故事 2、26、35、36、43、44、45、46、47）

**Blocked by:** 05、08

**Status:** ready-for-agent

- [x] 结合 05 的必要依赖和 08 的候选进度，以公开任务和章节重读区分已提交候选、已验证进度、当前生效分析和人工确认结果。任务内保留进度本身不授予正式采用权。
- [x] 采用前核对执行权、归属、原文与有效身份依据、权限、引用、人工决定及取消情况。可独立替换的成果按范围采用，必须一起成立的关联变化共同生效或共同暂缓。
- [x] 验证缺端关系不能作为正式事实，独立通过的事件及已有参与者不丢失。核对任务结果与实际交付范围一致，未决关系不能算作已完成。
- [x] 模拟失败、截断、漏报和暂时未知，仍有效的旧成果不得被删除。仅在授权范围内核实不再存在时允许移除相应旧自动判断，依据失效项不能继续冒充有效结果。
- [x] 分别运行正式章节和未保存草稿对照。草稿结果只归对应草稿，不能改变正式章节、其他草稿或新增正式保存历史。下游不能把工具历史、原始模型响应或失败候选当作事实。

## 受控证据

在无 .env 的独立工作树 backend 目录运行 `python -m pytest --noconftest -q tests/agent_validation/{test_adoption,test_draft,test_batches,test_dependencies,test_first_read,test_candidate_book}.py tests/agent_validation/test_controlled.py::test_shared_first_pass`。同步 09 后 31 项通过。受控任务使用临时 SQLite、回环提供方、实际 API 和 Worker。仅核对合成材料。

- 第 08 票记录的未决即失败是当时的对照。本票 test_unresolved_progress 先查回问题，再让提供方声明完成。任务实际交付四项事件、交接中的三位参与者和两条持有变化。所属缺端保留在 pending_relations 的 [1,0,2]，未进章节。成功和 applied 只表示已交付所列范围。
- test_ambiguous_action 的拿取者有两名候选。任务 pending_events 列明原因，章节只见下雨和钟响。需要工程师第二处身份的完整交接对照通过公开操作合并两处身份。采用沿用 Worker 终态事务内的执行权和取消检查，正式章节按项目和固定依据复核。
- test_omitted_and_unknown 与 test_same_excerpt_omission 核对事件漏报、缺关系、性质待定、同处多事件漏报。有效旧事件保留，deferred_ranges 标明暂缓范围，独立澄清仍更新。当前专项没有自动删除指令，漏报不能证明旧判断不存在。test_failed_refresh 对照截断与提供方错误，章节重读和历史不变。
- test_unsaved_draft 核对草稿回执的项目、章和草稿编号，正式章节、人工决定和历史保持原状。草稿沿用任务归属隔离，无服务端草稿写入。运行中编辑、迟到取消及放弃草稿的中断对照由后续票据验证。未验证真实模型质量。

同步 11、17 后复测 test_adoption.py、test_draft.py 和 test_batches.py 中的 test_truncated_after_verified、test_truncated_first、test_unresolved_progress，共 9 项通过。包含首次截断后分段再次截断的失败对照。改动的五个应用文件局部 Pylint 10.00/10。
