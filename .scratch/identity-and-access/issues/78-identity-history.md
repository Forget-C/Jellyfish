# 78: S06c 权限补验

**What to build:** 围绕补查、决定、迟到和恢复补验七项，另两项仅补权限部分。（S02d 用户故事 29～33、69、82、93、120、122、139、140）

**Blocked by:** 48、63、64

**Status:** ready-for-agent

**交付范围**　G 集成。沿用 S02b 受理与恢复，按适用路径复用 S02c 预算与停止规则，Agent 复验按需复用 S02a 开发入口。

**验收边界**　复用 S06c 分类、身份与指代的原公开路径，真实浏览器、实际 Worker 和工具配本地受控提供方。

- [x] 21.3 在补查中撤回项目读取，核对实际反馈、实收和采用结果，区分资料变化及停用模型，不宣称单份摘要可独立撤权。31.4 无权定位不暴露内容或选同名项。
- [x] 32.3、33.2 分别核实单项与批量决定时的授权、原位置、出处和已有人工保护。选择、筛选、取消均不写，旧选择不覆盖新决定。
- [x] 43.1、43.4 核对任务归属、重开与迟到，撤权后无错属结果、复活弃稿或重复外发。48.2 在恢复前失权，检查原任务、依据、额度及已有输入。七项逐条留证。
- [x] 44.4 只补恢复权限，保留剧本、方案及文件使用方缺口。54.3 不以受控撤权代替完整恢复及零事件证据。原累计 228/242 项、101/104 条故事及未验证范围保持原状。

## Comments

按 [S06c 原验收](../../chapter-classification-identity-reference/evidence/acceptance.md) 逐项补充受控主体证据。保留 **228/242 项、101/104 条故事**的历史累计、原缺证 14 项和 3 条故事，未改原票结论。本轮在 `d927db6bd` 开始，后同步 `5ac245c8e`。真实 Chromium 使用隔离 SQLite、临时存储、公开 API、实际 Worker 和合成提供方。补查与中断另用实际 Agent、Skill、工具和回环 HTTP 提供方。身份及权限变化只由隔离服务装配。没有验证真实账号、共享 MySQL 或 S06d。

| 原项 | 操作和可观察结果 |
| --- | --- |
| 21.3 | test_chapter_summary_from_worker_scope 在第二次实收工具反馈“医生名叫林渡。”时，分别撤回 Worker 原主体的项目权限、修改摘要、停用供应商。均止于两次实收，回执分别为 task_access_denied、directing_output_invalid、chapter_model_changed。原章公开回读未变。合法组实收三次，未传他章正文。test_inquiry 另对照缺反馈、错章、重复、反证和合法合并。没有单份摘要独立撤权结论。 |
| 31.4 | chapterLateAnalysis --withdrawn 在 default/other 写同名“停稿”后直达 admin 的分析链接，任务结果 404，页面提示不可用、有返回入口，未显示两稿内容或定位替代稿。chapterTaskRecovery 另核同名“夜归”原任务、另一人本机稿及原人重开。 |
| 32.3 | chapterSingleDecision 将第一个“他”改指周宁并填写解释，第二个排除林渡后留白，动作指向新增的老王。原人降为只读后建章 403，按原编号读章 404。恢复后重开指定稿、核实无回执，再建章 201。三个位置、原文和人工解释分别核对，自动理由仍为“承接前句”。错误正文、改名冒用均 409。窗口交还后只解除一处保护，提供方总实收两次。 |
| 33.2 | chapterBatchReferences 选择六处中的三处，取消、接管和交还均不沿用旧选择。排除与撤销保留独立手改，改指只生效在第 6 和 10 字，原人工第 8 字不变。降为只读时保存 403，公开回读不变。恢复后核实再保存成功，reader 重放 403，既有决定不变。 |
| 43.1 | chapterReadingLifecycle 新稿重开找回排队分类并停止，创建保留已完成身份。正式章放弃本机改动未取消独立任务。原文与解释改变后旧分析仅供查看，历史仍一条。五次受理、两次排队取消、三次实收。chapterLateAnalysis --withdrawn 同一任务换人被拒，原人重开仍是接管后输入。 |
| 43.4 | chapterLateAnalysis 在实收后接管和续写。合法迟到保留焦点、选段和滚动位置，不带入正式理解。另一次放行回包前将同一 admin 降为只读，原任务 task_access_denied，重开保留新输入，未建章，实收仅一次。chapterAnalysis 验证丢失取消回执和主动弃稿，均未复活。 |
| 48.2 | test_inquiry 在第三次请求前中断，独立 Worker 恢复前撤回项目权限。原任务标识不变，终态失败 task_access_denied，实收和回执分阶段请求合计均为两次，未外发关键摘要，原章不变。对照合法继续、摘要改变、人工身份改变及解释改变，合法组三次实收、一工具、一轮修正，改变组均未续发或覆盖。 |
| 44.4（仅权限） | chapterHistory 降权后整条恢复 403，失读拒绝历史，恢复资格后仍可读原记录。chapterUnderstandingHistory 对照同文不同决定、恢复入本机、主动保存、原画布不变。正式剧本、拍摄方案和文件使用方的联合保护仍缺证。 |
| 54.3（仅本次观察） | 上述用例未见无权采用、弃稿复活或重复外发。保留历史语义反例及修正记录，不证明完整恢复、真实模型质量或全域零违规。 |

### 复验

- 在无 .env 的 backend 用隔离解释器运行 `python -m pytest -q tests/test_task_dispatch.py tests/agent_validation/test_identity_inquiry.py tests/agent_validation/test_identity_clues.py`，首轮 37 通过。同步 68 后重验 withdrawn 和 revoke 两项通过，扩充停用对照及原章回读后 `tests/test_task_dispatch.py -k chapter_summary_from_worker_scope` 七项通过。组间有重叠。
- 在 front 以 Node 24.22.1 分别运行 `node tests/<上表旅程名>.browser.mjs`，chapterLateAnalysis 另加 `--withdrawn`。每次新建 TMPDIR 下的 JELLYFISH_BROWSER_OUTPUT，设 CANVAS_TEST_PYTHON 指向测试解释器，运行副本仅改监听端口为 39878～39883。单项决定首次直接刷新未找到核实按钮，改为按原稿号重开后通过。根目录 `pnpm --dir front run typecheck` 通过。只增补测试与证据，未修改生产代码。
