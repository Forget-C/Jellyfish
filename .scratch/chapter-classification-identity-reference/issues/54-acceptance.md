# 54: 同版本复验与分阶段交接

**What to build:** 按 104 条故事归纳已证能力及受阻项，分开受控证据、真实语义和后续联验范围。（S06c 用户故事 23、38、65、66、67、74、90、91、98、101、102、103、104）

**Blocked by:** 49, 50, 51, 52, 53

**Status:** ready-for-agent

**验收边界**　同一版本分批复核真实浏览器、无模型 V1、受控 V2 与隔离 MySQL 专项。按公开入口证据逐条对照 104 条用户故事，区分已验证、失败、修正复验、跳过、未进入和缺证。真实语义独立列示。

- [x] 确认联验使用 S06b 实际原文、S04a 共用定义、S02b 执行及相应的 S03、S02c 能力。按阶段列出首次判断、工具查证、修正、采用、人工处理和重开证据，覆盖 40 种布局及实际发生的并发交错。
- [x] 按分类、身份、角色、提及及指代分别核对必需项、同异、误指、漏标、无据确认和不必要未决。精确率按正确提取数除以提取数，召回率按正确提取的必需项数除以必需项数，零分母记不适用。
- [ ] 关键样本必需项全部正确、排除项零采用、独立有效成果全部保留。确定性无效采用、越权、下游改判身份、突破两轮、覆盖人工决定、重复生效或扣减、虚报完成、超额新增执行和恢复丢失均为零。
- [x] 保留 S02c 第 32 票、F637 与历史第 80 票的原结论。分别列出身份未就绪、身份就绪仍错判所有权、找回已读位置和取得新证据。Q64 未授权或未执行仍为未验证，不改历史第 80 票首轮失败、其余两轮及第 81～84 票未验证状态。
- [x] 分列实收、用量、可核实费用和受阻能力。完整事实与执行实验按 S06a、S06d 交接，综合核对和大纲留给 S06e，无图谱整章留给 S06f，跨章及项目写入留给 S04b，完整建章与剧本留给 S07。未有证据的能力不据此放行。

## Comments

### 审查前初验

- 从 `bbc547aa0186c8824daa1e04c71d43f8352d4ce8` 建独立树，核对审查起点 `f59969164` 及 49～53 已合入。按[逐项证据](../evidence/acceptance.md)记录 104 条故事、242 项条件。仅改验收资料，未改业务、测试或接口，保留各票首次结果与未通过状态。当前表限已有公开断言及其标注版本，第一项待同版各组汇总。
- 评分按各样本原句核对位置、适用条件、排除项和目标。51 的三入口旅程经本票同版复验，Node 24.22.1、Chrome、隔离 SQLite、真实 Worker 和回环提供方。用 `node front/tests/chapterUnderstandingJourney.browser.mjs` 的临时副本，仅改导入路径、端口到 15154/18154 并打印保存重开的公开 GET 指代。三个入口实收与重开断言通过，但四处「承接前句」证据不足以唯一确定。第三项失败，另缺真实账号撤权、完整使用方与恢复保护证据。真实语义未验证。未读取真实材料、未调用真实模型或真实存储。
- Docker 缓存 MySQL 8.0.39，临时容器、随机回环端口、独立空库和 tmpfs。无 .env，清空环境。普通后端在 backend 下用 `python -m tests.isolated_mysql` 执行 migrate、seed、pytest -q -rsf -m integration。9 项专库首轮补验拒绝同库，改用新建的专用演练库，迁移和种子后只向测试传其 JELLYFISH_TEST_MYSQL_URL，`python -m pytest -q -rsf tests/test_storyboard_retirement.py -m integration` 全过。合计 133 通过，3 项真实存储跳过。
- 独立 MySQL 浏览器逐库用 `CANVAS_BROWSER_DATABASE_URL` 指向临时库，`CANVAS_TEST_PYTHON` 指向本票 Python，依次执行 `node front/tests/chapterConflicts.browser.mjs`、`node front/tests/chapterConcurrency.mysql.mjs` 和 `node front/tests/chapterLateAnalysis.browser.mjs`，3 项通过。双连接同等写锁、旧回执重放、丢失响应恢复与迟到接管已核，限实际发生的交错。
- 后端以 `python -m pytest --noconftest --collect-only -q tests/agent_validation/test_mysql*.py` 收集 61 个唯一节点。每节点新建空库，指定测试 URL，依次用 `python -m pytest --noconftest -q -rsf --tb=short` 加节点名运行。逐份核对清单与结果 61/61，含 49 的 8 个、50 的 20 个。回执不明保留占用，429 未实报的实际用量仍未知。上述容器已退出并清理。
- 52 在同版取得 40 个不同布局组合。41 首次第二次实收为空，端口释放后 15154/18154 独立复验通过，未改脚本逻辑，保留时序疑点。另保留普通后端 5 项解释测试失败、前端单测 2 项失败和 lint 15 项既有问题。其余同版批次与审查后最终验收待补。核对矩阵编号、行数、190 个链接和 git diff --check。

### 审查后分批复验

- `b6cc3d18e` 隔离树，沿用合成样本与回环环境。backend 运行 `python -m pytest --noconftest -q -rsf --tb=short tests/agent_validation/test_{reference*,downstream_questions,source_mentions,reading_cost,chapter*,source_revision,dependencies,rework}.py` 共 131 通过，含直接疑问及依赖修正、明确解释前后两组。另跑 `python -m pytest -q -rsf --tb=short tests/test_chapter*.py`，144 通过，25 项需 MySQL 跳过。
- 依初验独立空库方式重跑 49、50 两组，逐节点 8/8、20/20。其他 MySQL 沿用 `2e6fbe34f`，详见矩阵。Node 24 临时副本只替换绝对导入与端口，15154～15156、18154～18156，chapterUnderstandingJourney、chapterDownstreamQuestions、chapterCounterevidence 三脚本均通过。51 额外反例按相同标准由 4/8 修正至 8/8。保留初验失败和真实权限、恢复缺口，第 3 项仍不勾选。第 1 项待全量批次归并。

### 最终验收

- 在 `b17933035` 对照 `6cc309100` 的 backend 和 front，内容完全一致。按原隔离方式运行 chapterUnderstandingJourney、chapterConfirmations、chapterCounterevidence 和 chapterUnderstandingLayouts，仅在临时副本替换导入路径与端口。确认重试、反证提交、三入口和 40 个不同布局组合均通过。另用 8 个独立临时 MySQL 空库串行核对 49 的三组和 S06b 44 六组，扣除共同的迟到接管组后 8/8 通过。
- 第 1 项按已验收的阶段、入口、布局和实际竞争勾选。第 3 项仍缺真实撤权及恢复保护等完整证据，保留原失败。全表 104 条故事中 101 条受控成立，242 项中 228 项通过，余 14 项缺证。初验、修正和范围见[矩阵](../evidence/acceptance.md)。浏览器按脚本跨批次汇总 92/103，未通过 11 项均在基线复现，仍算失败。
- `6cc309100` 普通全量经独立 MySQL 补验，去重 2365 通过、3 真实存储跳过，Agent MySQL 61/61。后端与 `b6cc3d18e` 相同，复用该版 904 项受控验证和 Pylint 10/10。
- 最终等价树 `b17933035` 前端单测 148/148。核对 346 行、194 个相对链接及 228 项勾选，git diff --check 通过。
