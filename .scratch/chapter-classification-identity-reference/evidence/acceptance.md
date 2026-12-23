# S06c 受控证据与分批复验

固定审查起点 `f59969164`，集成候选 `bbc547aa0186c8824daa1e04c71d43f8352d4ce8`。审查后复验至 `6cc309100`，未放行范围见下表。下表保留各票实施版本与复验的有效证据。以修复后对应范围的复验为准，初验失败保留在原段落。未将本表计数用作同版测试通过数。

- 故事编号对应[规格](../spec.md#user-stories)。例如 26.2 表示第 26 票自上而下第 2 个验收项。每组的票名链接到完整条件、初次失败、命令与当时版本，测试名链接到断言。故事按实际用户目标判断，一条故事可以只需要某验收项的一部分。反过来，章内行为成立也不能覆盖跨章或撤权。
- 已通过限所列合成输入、公开入口与断言。修正后复验通过含夹具或操作步骤修正，原失败仍见对应票据。失败指有直接反例或执行断言失败。缺少证据代表已有部分对照但不足以确认整个条件。跳过、未进入、真实语义未验证在批次及边界处单列，不计通过。所有登录账号、真实制作、真机、任意原文语义及计费主张均排除在受控通过范围外。
- 验收数字按逐条判定汇总，未沿用旧勾选。故事和验收项分别统计，不相加，重跑不多计。无新实现，复用公开测试，不把任务成功直接当作全部判断达标。

| 范围 | 已通过 | 修正后复验通过 | 失败 | 缺少证据 | 合计 |
|---|---:|---:|---:|---:|---:|
| 故事 | 32 | 69 | 0 | 3 | 104 |
| 验收项 | 108 | 120 | 0 | 14 | 242 |

故事 98、99、101 缺跨章、正式剧本或真实下游保护证据。初验时验收项分别为 108、119、1、14。51.3 的结构断言扩展至确定性并复验通过，54.3 的直接反例已修正，整体仍缺证。真实账号、非授权模型和后续阶段没有进入本批测试。

## 初验（bbc547aa0）

1. S06b 正文经 01、51 两种创建与已有章节进入。07 的表格与重复镜号、10 的单元及 04 的 Unicode 位置共同核对顺序和间隔。03 对 S04a 共用类型及字段，39 对项目对应。S03 的比较、选择与联动在 17、33、34、35 分别看取消和提交。
2. S02a 无模型 V1 在 04、09、18、30、40、46 核对授权、证据、传递、前提和局部采用。受控 V2 用 S02b 公开任务、隔离库、实际 Worker、Deep Agents、Skill 和本地提供方。10 无预置初判，15 改变并行顺序，13 先取授权线索，19、20 对照零至两轮修正和停止，21 检查工具实收。40 在采用前插入人工决定，38 区分确认范围，43、44 重开，48～50 核对 S02c 中断、预留和轮次。
3. 隔离 MySQL 8.0.39，随机回环端口与合成独立库，清空应用环境。Chrome 依次执行 `chapterConflicts.browser.mjs`、`chapterConcurrency.mysql.mjs`、`chapterLateAnalysis.browser.mjs`，三个进程均返回 0。两个保存请求同时等锁，决定先写，拆分 409。响应丢失先查回执，迟到任务不覆盖接管后续写。未制造的反向竞争不推定通过。一般集成迁移与种子后运行 `python -m tests.isolated_mysql pytest -q -rsf -m integration --tb=short`，124 通过、12 跳过、2232 未选。3 项真实存储跳过。另 9 项需分镜专用库，首次补验把临时副本同时配置成应用库，保护性拒绝 9 项，未接触已有数据库。对新建专用临时库运行迁移与种子脚本，仅传 JELLYFISH_TEST_MYSQL_URL，用原生 pytest 单跑 tests/test_storyboard_retirement.py，9/9 复验通过。合计 133 通过，3 跳过。
4. 52 的 chapterUnderstandingLayouts 在候选版复验 40/40，逐项对照输出恰为规定 10 个视口 × mist、solid × zh-CN、en-US，触控为模拟。前端 typecheck 通过，lint:check 仍有 15 项既有问题。前端单测 146/148，清单与英文文案检查失败，26 个章节脚本未进全套件，5 条英文缺失。布局旅程通过不覆盖该缺口。41 首次读实收列表时缺第二条，JSON.parse(undefined) 失败。54 树端口预检一次占用未执行，释放后 15154/18154 原流程独立复验退出 0。两次正式受理及一次草稿受理均 201，原稿和哥哥改稿实收符合预期。第 35 行只等入口可见就读取实收，仍有时序风险。其余批次待归并。
5. 普通后端 2368 项中 2165 通过、5 失败、198 跳过（195 项 MySQL 条件、3 项真实存储），test_chapter_explanations_api.py 有 5 项同版复现失败，涉及解释改稿、错误摘录、未确认保存、交叠选段和重复引文。story_project 查询 Chapter.project_id 时，_FakeStudioDB.scalar 仅接受 ChapterHistory，测试尚未完成相应业务断言。不能用 05、23、32 已有浏览器旅程代替这组回归。

6. MySQL Agent 在独立库逐节点复验 61/61。对照收集清单与 61 个退出成功的单节点结果，49 的 8 个与 50 的 20 个节点均为子集。49 的重复受理同时等锁，取消实报按 240/75 结清。50 的最后一轮争用只有两次修正，失败方收到上限提示。共享授权仅限两份明确关联的合成稿。未将普通测试跳过和单独批次混计。

## 分项评分

按各测试原句另列必须命中的最小集合，计量对象为业务采用重读的条目。精确率为正确提取数除以提取数，召回率为正确的必需项数除以必需项数。零分母不适用。重复执行同一输入不增分母。角色和动作分开计，未定阶段不扣身份分。下列分数只描述合成对照的指定切片，未做真实模型评估。

| 类别及样本 | 必需、允许、排除与依据 | 精确率 | 召回率 | 错误核对 |
|---|---|---|---|---|
| 分类与用途 07 | 页眉 1，重复镜各 3，镜05 一处，回顾、计划、对白、待补、跨集、场记、不能露脸、甲各 1。核对 16 处摘录及字段，末项可带疑问，不能露脸同时保留分镜和身份用途 | 16/16 | 16/16 | 引用不增镜，未漏排版位置。只验给定分类与保存结果 |
| 身份 53 | 同名两小周分开，甲班与蒙面人同组，铜印允许两种完整引文，无名客独立，画像排除 | 首判 3/5，修正及采用各 4/4 | 首判 3/4，修正及采用各 4/4 | 首判漏合 1，遗漏与误合 0。修正后三类均 0。去反证只得 2/4 召回，错引取印 3/4 |
| 角色 26 | 青年与老年各一，手杖仅在第二句。第三句未说明阶段，不应多建角色 | 2/2 | 2/2 | 同属林渡，两个角色未误并，阶段未定合法 |
| 提及 22 | 张明、张宁、老张、刚才说话的人各两处。允许老张多候选，排除他、自己 | 8/8 | 8/8 | 候选中另有两处孤立代词，采用 0，重复位置漏标 0 |
| 指代 26 | 10 伸手指青年、22 回应指老年、33 转身只指林渡。各有本句主语，末项不得自动补阶段 | 3/3 | 3/3 | 错指、无据确认、漏标、不必要未决各 0。23 另以两条明确解释交换两他与动作，不合并统计 |

### 三入口的额外反例

51 的浏览器脚本覆盖传递与保存。为独立核查，按原任务流程用 15154/18154 临时端口执行，只增加正式章重开 GET 的位置、确定性、理由与依据输出。三个入口均退出正常，八处回读完全一致。以下按同稿一次计。原始输入取 [chapterUnderstandingJourney](../../../front/tests/chapterUnderstandingJourney.browser.mjs) 的七行合成稿。

| 码点起点 | 受控提供方给出的目标 | 业务回读与人工核查 |
|---|---|---|
| 36、39 | 两个他分别为林渡、林宁 | 均已确定。引文同时出现青年林渡、老年林渡和林宁，无法排除对调 |
| 41 | 扶住桌子为林渡 | 已确定。动作可由任一人执行，缺独立解释，不能由未明主体递推 |
| 46 | 他们两人为林渡和林宁 | 已确定。仍可能是同一身份的两阶段，单凭在场不能证明集合 |
| 63、66、70、72 | 外层我你为林渡、林宁，内层我你为林宁、林渡 | 均已确定。按该稿给定两人对话、引号和「林渡对林宁转述」「你说过」核对内外层换位 |

按预期标出这八个位置、前四处需要保留未决或有据多解、后四处按双人对话核对的口径，精确率 4/8，召回率 4/8。漏标 0，不必要未决 0，依据不足却确定 4，另有明确相反证据的错指 0。前三个确定判断和集合均仅引上一句，理由都是「承接前句」。人工复核发现合成输出的依据不足，单验位置无法检出。不能由受控回包推断真实模型犯错率，亦不能以指向与夹具相同记为语义正确。该组限制 54.3，51.3 仅证往返和单向交接。

53 的错误分组仅用于检验评分器。真实语义、全样本独立评判和关键反例全零结论尚不成立。

### 审查后复验

- `4ff9d552a` 修正多方同场时仅凭场景总述就确定所指的问题。上表为初验失败记录。以相同七行稿和相同的八处标准，在 `b6cc3d18e` 重跑 51。三个入口的 36、39、41、46 均保留原候选，确定程度变为有倾向。63、66、70、72 仍按内外层对白确定。正式章回读与重开一致，八处判断精确率和召回率均为 8/8。按此样本标准，错指、无据确定、漏标和不必要未决各 0。前四处的正确行为是保留不确定性，不能作为唯一目标已解析的证据。
- [明确解释对照](../../../backend/tests/agent_validation/test_reference_reading.py) 同一组四处先有倾向。提供方实收作者指定青年林渡看林宁、扶住桌子并一起出门的解释后，四处才确定。新增解释使全文身份 complete 为假，指代任务结束后身份仍与解释生效时完全相同。
- `2e6fbe34f` 首轮 [依赖修正](../../../backend/tests/agent_validation/test_reference_submissions.py) 失败，将受影响的依赖误报成直接身份疑问。修复后重验第 8 位直接命中疑问不可改判，第 10 位仅依据失效，换用独立林渡出处后可核验，原第 6 位保留。下游仍未改判上游身份。
- `b6cc3d18e` 复验指代及关联 131 通过，普通章节测试 144 通过、25 项需 MySQL 跳过。独立 MySQL 逐库复验 49 的 8 项和 50 的 20 项均通过。复用 `2e6fbe34f` 的 MySQL 全组，普通 124 项、专用分镜库 9 项、未标记 62 项共 195 通过，真实存储 3 跳过，Agent 61 通过，浏览器 3 通过。前述 28 项属于 61 的子集。两版间业务改动仅细分逐处指代提交的两种错误，按需读取仍以是否有争议判断。各批次数不叠加。
- 54.3 仅解除上述直接反例。真实账号撤权、历史恢复涉及的正式剧本和使用方等仍缺联验，不能宣称所有样本和所有权限路径零违规。

## 最终代码的复验范围

最终代码 `6cc309100ef88bce8e53a5abb544916c2d244d1e`。独立验收树 `b17933035` 仅有第 54 票及矩阵文字差异，已比较 backend、front 完全一致。以下按相同代码和相同被测行为归并，旧版失败不从初验记录删除。

- 使用 Node 24.22.1、Chrome、空环境、SQLite、实际 Worker 和本地受控提供方，按 15154～15157、18154～18157 执行 chapterUnderstandingJourney、chapterConfirmations、chapterCounterevidence、chapterUnderstandingLayouts。三入口均通过，逐处回读仍为四处有倾向、四处已确定。确认预览失败后立即解除忙碌，保留两条不同解释，再次请求返回 200，正式读取两条解释及独立注解。修复前反证重试曾失败。
- 首批故事理解布局达到 34 组后套件超时。只调整总时限，未删操作。最终脚本逐一比对 1920×1080、1440×900、1366×768、1024×768、1024×440、390×844、375×768、767×800、768×800、683×384，均覆盖 mist、solid 及 zh-CN、en-US，40 项无遗漏和重复。原文、编辑器分别 40 项，沿用 `2e6fbe34f`，这两个脚本不依赖后续改动的确认重试和争议指代反馈。
- 独立 MySQL 浏览器使用 Docker MySQL 8.0.39、随机回环端口、逐脚本空库，15154～15161、18154～18161。49 的 chapterConflicts、chapterConcurrency、chapterLateAnalysis 三项通过。上游摘要称四项，未列四个名称。[S06b 44](../../chapter-creation-source-foundation/issues/44-mysql-tasks.md) 和 [46](../../chapter-creation-source-foundation/issues/46-acceptance.md) 明列六组，含重复的 chapterLateAnalysis，故增验 chapterTaskReceipts、chapterStopAnalysis、chapterAnalysis、chapterLocalDrafts、sourceComparison --replay。去重后 8/8。首次调度因 Bash 空参数在启动浏览器前停止，重跑核对八个独立退出码。双连接等锁、取消中建章被拒、核实后重放、接管续写、旧回执保护与手写保存限已执行的顺序。
- 前端选择 99 个章节脚本和 4 个关联入口。按唯一脚本汇总为 92/103，属于分批复验。首轮 `2e6fbe34f` 为 91 通过、12 失败。其后 `b6cc3d18e` 复跑涉及指代的 17 项，16 通过，反证重试超时。最后 `6cc309100` 对应代码重验上述四个脚本，包含修复后的反证与布局。无关脚本沿用首批结果，重复执行不增加分母。另 265 个未选，部分项目关联入口使用既有模拟数据，仅作回归。首批 typecheck 通过，单测首批与最终代码均 148/148 通过，lint:check 仍有 15 项既有问题。
- 余下 11 个浏览器脚本失败均在 `f59969164` 归档实跑复现。chapterRelocation 按钮缺失，chapterSave 等待最新访客超时，projectOverview 模拟画布缺 current_outputs，chapterCandidateProtection 同名按钮匹配两次，chapterObjectPicker 和 chapterObjectFilters 值不符，chapterReextract 坐标不符，chapterIdentity 筛选抽屉未关，chapterDeliveryProgress 临时编辑 409（基线首次通过、第二次复现），storyboardChapterClues 缺 expected_basis_version 422，chapterDelivery 图片预览遮罩拦截。均保留失败，不能从本轮受控验收推断这些路径正常。
- 最终 `6cc309100` 普通后端运行全量 2170 通过、198 跳过。MySQL 覆盖其中 195 个节点（124 常规、9 分镜专用、62 未标记），去重 2365 通过，仅 3 项真实存储跳过。该版 Agent MySQL 61/61（含 49、50 的 28 项）。后端与 `b6cc3d18e` 无差异，复用该版受控非 MySQL 904/904 与 Pylint 10/10。

## 历史限制与交接

- [S02c 32](../../agent-execution-budgets/issues/32-historical-analysis-counterexamples.md) 无预置身份时交接事件待查，只取另外三项。合并工程师且四身份就绪后，误将眼镜判给林渡并写回。[S06a 34](../../story-fact-contract-validation/issues/34-ownership-regression.md) 结构反证可隔离错项，仍缺工程师拥有。保留 [41 与交接](../../story-fact-contract-validation/evidence/handoff.md) 的 181/183。身份确认不能补此结论。
- F637 原三请求无法完成自主补查。已读全文后找回引文不产生新事实。21 第三次才实收编号九摘要，反向摘要不合并，对照两请求只发初判。该任务三请求一工具一修正仅证明指定章摘要路径。既有 F3 程序代查、四五请求诊断及 48 的人工追加均不计自主成功。
- 80 首轮可解析但有额外字段及 15 条缺端关系，结构失败，未进入定位和写回。104 条摘录、33 处重复是离线复核。其余两轮及 81～84 未验证。53 仅演练合成评分。Q64 真实语义未验证，未读取真实样本、未调用真实模型。另行授权参数与停止条件见 53。
- 47 的通读、分批实收 1、3 请求，串并均 4 请求 2 修正，等待和提前各 2 请求 1 工具，提前重取一次姓名。原票列重复字节、估算及耗时。53 合成实收 2 请求，回执 17061/1752、0.096 秒，墙钟约 1.547 秒。50 的成功回包每次合成实报 240/75，429 未实报。回执和预算估算不代替账单，真实 Token 和可核实费用未知。
- [S06b 46](../../chapter-creation-source-foundation/issues/46-acceptance.md) 保留 183/201。暂存按项目、章节及草稿区分，独立设备会话不证明账号隔离或撤权。S06a 的事实契约和执行实验到 S06d 接真实上游。S06e 综合与大纲、S06f 无图谱整章、S04b 跨章与项目写入、S07 完整建章与剧本均未进入。给定需求核对不证明真实使用方或文件保护联验。

## 故事索引

| 故事 | 结论 | 验收项和可观察结果 |
|---|---|---|
| 001 | 修正后复验通过 | 01.1 51.1 创意局部取用与直接输入形成同稿，未选海上大火不在实收 |
| 002 | 已通过 | 01.1 43.2 已存章改稿切页，正文与未交解释可重开 |
| 003 | 已通过 | 01.2 46.4 移除模型后空正文建章，保存不查身份 |
| 004 | 修正后复验通过 | 01.3 四种操作各有用途说明，导航无新增请求 |
| 005 | 修正后复验通过 | 05.1 41.2 同文主动重读与按变化更新分开，首次读取失败后同版复验通过 |
| 006 | 已通过 | 05.1 41.4 选段、身份及缺口补查不扩大为整章 |
| 007 | 修正后复验通过 | 05.4 建议随重试，主动发起可清，不写成事实 |
| 008 | 已通过 | 05.2 51.1 无工具能力禁智能，手工与创建可用 |
| 009 | 已通过 | 43.1 43.3 离开返回仍能停止，待核对可见，限本机会话 |
| 010 | 已通过 | 01.4 52.4 标记按需开启，复制保留原稿 |
| 011 | 修正后复验通过 | 31.3 31.5 查疑问后返回第二处和未交输入 |
| 012 | 修正后复验通过 | 52.4 键盘、模拟触摸可查并确认，真机未进入 |
| 013 | 修正后复验通过 | 02.1 八类可重读用途及适用范围 |
| 014 | 修正后复验通过 | 02.2 07.4 不能露脸句内分层，身份线索保留 |
| 015 | 已通过 | 07.2 回顾、跨集及场记分开，无重复事件 |
| 016 | 已通过 | 07.2 梦境与假设否定转述保留，未裁定实际经过 |
| 017 | 修正后复验通过 | 07.3 原稿镜号顺序保留，估算与限制分列 |
| 018 | 已通过 | 07.4 10.2 页眉可定位，纯文档不参与身份 |
| 019 | 已通过 | 02.4 分类疑问保留甲的原句 |
| 020 | 修正后复验通过 | 02.3 08.4 移除局部分类保留独立判断 |
| 021 | 修正后复验通过 | 06.1 06.3 批改只提交预览范围，跳过冲突 |
| 022 | 修正后复验通过 | 06.4 撤销后无关编辑仍在 |
| 023 | 已通过 | 08.1 08.2 两镜号各覆盖一次，重复与漏段可定位 |
| 024 | 修正后复验通过 | 10.1 51.2 无预置和图谱，实收后章内有身份 |
| 025 | 修正后复验通过 | 14.2 53.2 首尾归组依据来自后文，非预置答案 |
| 026 | 修正后复验通过 | 10.1 15.2 分类失败仍见场记与表格线索 |
| 027 | 修正后复验通过 | 05.3 10.2 42.1 已确认、排除和解释随获准正文 |
| 028 | 修正后复验通过 | 14.2 14.4 分批末段反证改归组，容量不足报剩余 |
| 029 | 修正后复验通过 | 03.3 六类共用定义，待定不冒充其他 |
| 030 | 修正后复验通过 | 11.2 一次钥匙可追踪，未用频次门槛 |
| 031 | 修正后复验通过 | 03.5 11.2 作者可指定追踪，普通陈设不强建 |
| 032 | 修正后复验通过 | 11.3 持续行动者用描述名，未知代词不建人 |
| 033 | 修正后复验通过 | 11.4 队与成员、怪手与整体分列，未造主人 |
| 034 | 修正后复验通过 | 03.2 两林渡改一名后目标标识不变 |
| 035 | 修正后复验通过 | 18.5 31.2 同异与正反出处可回查 |
| 036 | 修正后复验通过 | 10.5 有据空清单和截断状态不同 |
| 037 | 修正后复验通过 | 13.1 13.5 先读本章，唯一同名项目候选未写回 |
| 038 | 已通过 | 38.4 39.1 确认身份无需项目与演员 |
| 039 | 修正后复验通过 | 16.1 26.1 青年伸手老年回应，角色异而身份同 |
| 040 | 已通过 | 16.2 外观或年龄单变不自动拆分 |
| 041 | 已通过 | 16.2 38.2 默认角色不用另确认 |
| 042 | 修正后复验通过 | 26.2 转身仅知林渡，不补阶段 |
| 043 | 已通过 | 16.4 26.3 手杖有老年原句，青年特征为空 |
| 044 | 修正后复验通过 | 17.2 17.3 默认具体化可预览，未知处待核 |
| 045 | 修正后复验通过 | 12.1 林先生查两人，林工可反查 |
| 046 | 修正后复验通过 | 12.2 五种条件分存，未自动定所指 |
| 047 | 修正后复验通过 | 12.3 29.1 另一位可独立，下游仅提问 |
| 048 | 已通过 | 22.2 刚才说话的人只留当处 |
| 049 | 修正后复验通过 | 22.1 22.2 八次提及保留，他和自己不入列 |
| 050 | 修正后复验通过 | 22.3 老张两候选各保留依据及地点疑问 |
| 051 | 修正后复验通过 | 23.1 双他按两种解释交换，51 不证明无解释也唯一 |
| 052 | 已通过 | 23.1 32.1 扶住与两代词各自定位，可单改 |
| 053 | 修正后复验通过 | 25.3 两个雾镇回到不同位置，物件群体分验 |
| 054 | 已通过 | 24.1 说听、动作与缺席工程师分开 |
| 055 | 修正后复验通过 | 24.2 24.3 内层说话人不能只靠外层认定 |
| 056 | 已通过 | 25.1 确定两人与候选一人重开可区分 |
| 057 | 修正后复验通过 | 25.2 群体本身不接受个人，未明成员保留 |
| 058 | 已通过 | 23.3 标来源及确定性，未把自动判断改成人工 |
| 059 | 已通过 | 23.4 22.2 重要位置有注解，普通代词未混入提及 |
| 060 | 修正后复验通过 | 27.1 支撑、反证与理由可回原句 |
| 061 | 修正后复验通过 | 27.2 中间不明，末端不升级 |
| 062 | 修正后复验通过 | 27.2 两端已有身份仍显示断点 |
| 063 | 修正后复验通过 | 28.1 28.2 28.3 匿名、未知、明示留白与不能露脸分验 |
| 064 | 修正后复验通过 | 32.1 23.3 生效后可单改，其他同词不消失 |
| 065 | 修正后复验通过 | 29.1 29.3 陌生人仅提疑，不增人 |
| 066 | 修正后复验通过 | 30.1 30.2 手机主体待定不阻房间陈设 |
| 067 | 已通过 | 30.3 30.4 按用途区分可用、依赖与未处理 |
| 068 | 修正后复验通过 | 21.1 21.2 编号九摘要经工具首次送达后才合并 |
| 069 | 修正后复验通过 | 18.1 18.2 通过第三者统一前核两端反证 |
| 070 | 已通过 | 18.3 制服弱证不压明确不同 |
| 071 | 已通过 | 18.4 误认及镜像列疑，缺证不等于反证 |
| 072 | 已通过 | 09.2 转述回溯同一句，重复不增权 |
| 073 | 已通过 | 09.1 27.3 移除一组仍有独立组支撑 |
| 074 | 修正后复验通过 | 19.4 50.2 分批接管累计两轮，下游不能借余次 |
| 075 | 修正后复验通过 | 20.2 20.3 重复阅读或需取舍时提前止 |
| 076 | 已通过 | 19.3 20.4 回执列新冲突、已解和未完 |
| 077 | 修正后复验通过 | 31.2 同称展开阶段、指代与正反证 |
| 078 | 修正后复验通过 | 31.1 当前选段问题优先，可暂缓 |
| 079 | 修正后复验通过 | 32.1 03.1 选段新增或关联，只改该处 |
| 080 | 已通过 | 32.2 排除、解释、未知及留白不改原句 |
| 081 | 修正后复验通过 | 34.1 35.1 合并拆分先查角色与注解去向 |
| 082 | 修正后复验通过 | 35.2 无法分配留疑，未复制全部旧资料 |
| 083 | 修正后复验通过 | 17.1 36.2 36.3 章内角色改属保留身份，独立造型联验缺证 |
| 084 | 修正后复验通过 | 42.2 42.3 保留原值仍显示冲突影响 |
| 085 | 修正后复验通过 | 33.1 33.3 联动预览只处理选中位置，限当前编辑会话 |
| 086 | 修正后复验通过 | 38.1 38.2 先确认林渡不连带两阶段 |
| 087 | 修正后复验通过 | 38.3 42.4 平移沿用，新增与冲突重核 |
| 088 | 已通过 | 39.2 39.3 章内确认、映射与写入意愿分开，项目更新未进入 |
| 089 | 修正后复验通过 | 37.2 33.4 撤销最近调整保留无关手改 |
| 090 | 修正后复验通过 | 38.1 40.5 提交、核验、生效与确认可分辨 |
| 091 | 修正后复验通过 | 40.4 错来者仅影响自身，三处仍可读 |
| 092 | 修正后复验通过 | 35.3 拆分不能只移半组，旧引用未冒充有效 |
| 093 | 修正后复验通过 | 41.5 漏返与有据撤回处理不同 |
| 094 | 修正后复验通过 | 41.1 改结尾后实收前文和哥哥新句 |
| 095 | 修正后复验通过 | 41.3 位移可沿用，歧义保留旧文疑问 |
| 096 | 修正后复验通过 | 43.2 43.4 续写后迟到回执不抢焦点，限当前会话 |
| 097 | 修正后复验通过 | 43.3 49.1 停止确认后才建章，重放同请求不重复 |
| 098 | 缺少证据 | 43.5 44.5 当前理解与正式历史可分，缺跨章实际消费 |
| 099 | 缺少证据 | 44.2 44.3 同文确认可重开，缺带正式剧本的历史恢复保护 |
| 100 | 修正后复验通过 | 45.4 49.2 接管后旧回执不清输入，限独立会话 |
| 101 | 缺少证据 | 46.5 给定直接使用方提示成立，真实剧本及方案未进入 |
| 102 | 已通过 | 21.2 51.4 53.2 首判、查证、修正、采用和人工操作分查 |
| 103 | 已通过 | 47.4 48.5 50.4 实收、接管与预留可查，费用及429实际用量未知 |
| 104 | 已通过 | 53.5 54.4 54.5 合成与历史、真实和后续阶段分别列示 |

## 逐项证据

### [01 故事理解入口与正文共享](../issues/01-understanding-entry.md)

[chapterAdoption](../../../front/tests/chapterAdoption.browser.mjs)、[chapterEarlyCreation](../../../front/tests/chapterEarlyCreation.browser.mjs)、[chapterEntry](../../../front/tests/chapterEntry.browser.mjs)、[chapterTaskRecovery](../../../front/tests/chapterTaskRecovery.browser.mjs)、[chapterEditorLayouts](../../../front/tests/chapterEditorLayouts.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 01.1 | 修正后复验通过 | 创意、粘贴和列表续写切换同一输入框 |
| 01.2 | 已通过 | 移除默认模型，仅标题可建章并查看画布 |
| 01.3 | 修正后复验通过 | 展开四项说明，复制前后任务与历史不增 |
| 01.4 | 已通过 | 120 行窄屏保留选区滚动，宽屏双栏独滚，复制无标记 |
| 01.5 | 已通过 | 任务中心指定问题，失效编号键盘返回，390 模拟触摸 |

### [02 选段分类与用途](../issues/02-manual-classification.md)

[chapterManualClassifications](../../../front/tests/chapterManualClassifications.browser.mjs)、[chapterClassifications](../../../front/tests/chapterClassifications.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 02.1 | 修正后复验通过 | 混合稿八类重开核对范围栏 |
| 02.2 | 已通过 | 整句不能露脸与句内身份标记重叠共存 |
| 02.3 | 已通过 | 删选中行分类后重复行、镜号与独立注解仍在 |
| 02.4 | 修正后复验通过 | 待定构思另列，分类疑问保留原句理由 |
| 02.5 | 已通过 | 暂存及保存重读间隔相同，无模型及新场镜 |

### [03 可独立辨认的章节身份](../issues/03-identity-roster.md)

[chapterProfiles](../../../front/tests/chapterProfiles.browser.mjs)、[test_chapter_identity_profiles](../../../backend/tests/agent_validation/test_chapter_identity_profiles.py)、[test_chapter_story_profiles](../../../backend/tests/test_chapter_story_profiles.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 03.1 | 修正后复验通过 | 选段建同名档，描述名称与原句分存 |
| 03.2 | 修正后复验通过 | 两林渡异标识，改一名不移动另一出处和既有指向 |
| 03.3 | 修正后复验通过 | 六类与 S04a 字段表比对，待定只用通用项，拒非法多选 |
| 03.4 | 修正后复验通过 | 改类复核旧属性，旧稿无属性不补确认 |
| 03.5 | 修正后复验通过 | 无项目资料选段指定，保存重开仍为章内身份 |

### [04 判断与具体出处](../issues/04-anchored-claims.md)

[test_judgment_citations](../../../backend/tests/agent_validation/test_judgment_citations.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 04.1 | 已通过 | 组合字符及换行后重复短语第二处有独立位置 |
| 04.2 | 修正后复验通过 | 邻词或动作消歧，拒绝布尔偏移及越界，未默认首处 |
| 04.3 | 修正后复验通过 | 显示、可读、可改分验，非法区间被拒，间隙不作引文 |
| 04.4 | 已通过 | 多判断共享出处，撤去一处仅依赖者失去完整位置 |
| 04.5 | 已通过 | 林走改周走后旧单元失效，新位置可定位但指林仍错 |

### [05 分析范围与本次建议](../issues/05-analysis-request.md)

[chapterAnalysis](../../../front/tests/chapterAnalysis.browser.mjs)、[chapterFormalSource](../../../front/tests/chapterFormalSource.browser.mjs)、[test_chapter_one_shot_tasks](../../../backend/tests/test_chapter_one_shot_tasks.py)、[test_retry](../../../backend/tests/agent_validation/test_retry.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 05.1 | 已通过 | 新建及正式稿区分初判、更新、重析和补查归属 |
| 05.2 | 已通过 | 空文或无工具能力禁用智能入口，01 仍能建章 |
| 05.3 | 修正后复验通过 | 实收夜班背景、有效解释与排除，待核解释未发 |
| 05.4 | 修正后复验通过 | 建议与原决定并存先取舍，重试保留，主动重发可改清 |
| 05.5 | 已通过 | 同意图实收去重，切换后可见停止与进度 |

### [06 分类批改、排除与撤销](../issues/06-classification-review.md)

[chapterClassificationReview](../../../front/tests/chapterClassificationReview.browser.mjs)、[chapterRevisionImpact](../../../front/tests/chapterRevisionImpact.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 06.1 | 修正后复验通过 | 预览列冲突和跳过项，取消后重读原值 |
| 06.2 | 修正后复验通过 | 只排除一用途，10 实收仍有同句身份依据 |
| 06.3 | 修正后复验通过 | 未选重复行不动，改选或失编辑权后旧预览不可交 |
| 06.4 | 修正后复验通过 | 撤销留无关手改，刷新检查暂存，保存后查历史 |

### [07 独立分析内容用途](../issues/07-classify-source.md)

[chapterIndependentClassification](../../../front/tests/chapterIndependentClassification.browser.mjs)、[test_chapter_one_shot_tasks](../../../backend/tests/test_chapter_one_shot_tasks.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 07.1 | 修正后复验通过 | 分类实收含表格场记和有效解释，无身份前置 |
| 07.2 | 已通过 | 区分回顾、跨集和假设否定等语境，无事件写入 |
| 07.3 | 修正后复验通过 | 限制、建议、估时与剧情时间分存，引用编号未增镜 |
| 07.4 | 修正后复验通过 | 同处保留身份和拍摄用途，页眉仍可定位，疑问可见 |
| 07.5 | 已通过 | 核对回执、采用及重开原句，身份清单仍空 |

### [08 分类缺口和有效复用](../issues/08-classification-coverage.md)

[chapterClassificationGaps](../../../front/tests/chapterClassificationGaps.browser.mjs)、[test_classification_gaps](../../../backend/tests/agent_validation/test_classification_gaps.py)、[test_source_coverage](../../../backend/tests/agent_validation/test_source_coverage.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 08.1 | 已通过 | 两处镜01各计一次，重叠用途与重复消费分开 |
| 08.2 | 已通过 | 按起点补缺保留可靠区间，截断未返处仍显示缺口 |
| 08.3 | 已通过 | 人工范围不被整句覆盖，自动文档标签未滤掉反证 |
| 08.4 | 已通过 | 撤分类重读仍有其他用途与注解，身份未随覆盖完成 |

### [09 同源证据与独立支持](../issues/09-evidence-groups.md)

[test_chapter_evidence](../../../backend/tests/agent_validation/test_chapter_evidence.py)、[test_story_evidence](../../../backend/tests/agent_validation/test_story_evidence.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 09.1 | 已通过 | 合读缺一句失效，独立完整组继续支撑 |
| 09.2 | 已通过 | 转述和重复回答同源，未提升弱证据 |
| 09.3 | 已通过 | 反证限于指明的时期、条件和判断 |
| 09.4 | 已通过 | 循环与待核中间项分别定位断点 |
| 09.5 | 已通过 | 错对象和待语义复核分列，不据位置判断语义 |

### [10 无预置身份的全文初判](../issues/10-first-reading.md)

[chapterIdentityReading](../../../front/tests/chapterIdentityReading.browser.mjs)、[test_identity_reading](../../../backend/tests/agent_validation/test_identity_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 10.1 | 修正后复验通过 | 空清单初判一次，核实单元、注释及场记顺序 |
| 10.2 | 修正后复验通过 | 排除纯文档，不能露脸同句线索仍实收 |
| 10.3 | 修正后复验通过 | 重读稳定标识与依据，首轮无强制工具或事件 |
| 10.4 | 修正后复验通过 | 自动结果与人工身份分开，未写项目 |
| 10.5 | 修正后复验通过 | 有据空表与遗漏、错引、截断和失败分验，旧判断仍在 |

### [11 匿名、群体与独立对象](../issues/11-object-recognition.md)

[chapterIndependentObjects](../../../front/tests/chapterIndependentObjects.browser.mjs)、[test_identity_reading](../../../backend/tests/agent_validation/test_identity_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 11.1 | 修正后复验通过 | 六类按实际辨识依据重读，无频次阈值 |
| 11.2 | 修正后复验通过 | 一次钥匙独立，陈设不入表，未加筛选请求 |
| 11.3 | 修正后复验通过 | 持续行动工程师有描述名，孤立他仅留疑问 |
| 11.4 | 修正后复验通过 | 队与成员、怪手与整体分立，缺席者不补在场关系 |
| 11.5 | 修正后复验通过 | 重开核对跨段位置，少依据列疑问 |

### [12 称谓映射与同名候选](../issues/12-aliases.md)

[chapterAliases](../../../front/tests/chapterAliases.browser.mjs)、[test_identity_aliases](../../../backend/tests/agent_validation/test_identity_aliases.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 12.1 | 修正后复验通过 | 林先生检出两人，林工可逆查身份 |
| 12.2 | 修正后复验通过 | 逐项核对五类条件，唯一命中未定所指 |
| 12.3 | 修正后复验通过 | 另一位独立成候选，条件不足保持未决 |
| 12.4 | 修正后复验通过 | 改名重读旧称呼及标识，代词不入表 |

### [13 按授权补查辨识线索](../issues/13-authorized-lookup.md)

[test_identity_clues](../../../backend/tests/agent_validation/test_identity_clues.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 13.1 | 修正后复验通过 | 先取本章候选，指定章只回获准摘要 |
| 13.2 | 修正后复验通过 | 分处查证区分空、已给及尚有下页 |
| 13.3 | 修正后复验通过 | 越权、失效和非法游标查询失败分报，未模拟存储故障 |
| 13.4 | 修正后复验通过 | 重复只回引用，压缩摘要可续取，未模拟平台自动压缩 |
| 13.5 | 修正后复验通过 | 唯一同名项目候选未写回，本章可独立采用 |

### [14 长章分批与首尾核对](../issues/14-split-reading.md)

[test_identity_batches](../../../backend/tests/agent_validation/test_identity_batches.py)、[test_reading_cost](../../../backend/tests/agent_validation/test_reading_cost.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 14.1 | 修正后复验通过 | 一次通读对照按单元分批，顺序可还原 |
| 14.2 | 修正后复验通过 | 黑衣人是或并非林渡，统一核对后才归组 |
| 14.3 | 修正后复验通过 | 实收去重后仍有反证、解释与排除 |
| 14.4 | 修正后复验通过 | 超容量、截断或漏批保留已验部分，未读范围未算完成 |

### [15 分类与身份独立执行](../issues/15-parallel-readings.md)

[test_independent_readings](../../../backend/tests/agent_validation/test_independent_readings.py)、[test_classification_gaps](../../../backend/tests/agent_validation/test_classification_gaps.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 15.1 | 修正后复验通过 | 分类先、身份先及并发均回读两项，修复互斥与结果丢失 |
| 15.2 | 已通过 | 分类失败时身份仍实收场记和拍摄线索 |
| 15.3 | 已通过 | 分类完整仍报身份遗漏，身份失败保留分类 |
| 15.4 | 修正后复验通过 | 倒序完成采用一致，无额外汇总请求 |

### [16 阶段、形态与默认故事角色](../issues/16-story-roles.md)

[chapterStoryRoles](../../../front/tests/chapterStoryRoles.browser.mjs)、[test_identity_reading](../../../backend/tests/agent_validation/test_identity_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 16.1 | 修正后复验通过 | 林渡两阶段同属一个身份，角色标识、时期、出处不同 |
| 16.2 | 已通过 | 衣着及年龄等变化不自动建立显式阶段 |
| 16.3 | 已通过 | 只知林渡保留阶段疑问，未补默认 |
| 16.4 | 已通过 | 手杖只在老年原句，无制作资源写入 |

### [17 故事角色新增与阶段细化](../issues/17-amend-roles.md)

[chapterStoryRoles](../../../front/tests/chapterStoryRoles.browser.mjs)、[test_chapter_one_shot_tasks](../../../backend/tests/test_chapter_one_shot_tasks.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 17.1 | 修正后复验通过 | 手工建角色并改名，引用与正文不动 |
| 17.2 | 修正后复验通过 | 默认具体化前 ListComparison 比较，取消无改动 |
| 17.3 | 已通过 | 确认只分配可判明引用，其他单列 |
| 17.4 | 已通过 | 重开区分隐含与明确，实收仍一次，未接既存制作默认值 |

### [18 身份同异与整组反证](../issues/18-identity-conflicts.md)

[test_identity_groups](../../../backend/tests/agent_validation/test_identity_groups.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 18.1 | 修正后复验通过 | 两条独立连接归组，沿两出处可追溯 |
| 18.2 | 修正后复验通过 | 第三者不能绕过两端反证或人工排除 |
| 18.3 | 已通过 | 共同制服等弱项与连续动作分验，弱项不作支持 |
| 18.4 | 已通过 | 误认等歧义触发定向复核，无依据不算反证 |
| 18.5 | 修正后复验通过 | 改稿移动两端，反证失位只标相关冲突 |

### [19 阶段内集中回溯与两轮上限](../issues/19-bounded-reassessment.md)

[test_identity_corrections](../../../backend/tests/agent_validation/test_identity_corrections.py)、[test_identity_batches](../../../backend/tests/agent_validation/test_identity_batches.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 19.1 | 已通过 | 初判及一、二轮分别终止，独立者保留 |
| 19.2 | 已通过 | 实收请求与 identity_rounds 分计，工具定位不占轮次 |
| 19.3 | 已通过 | 核对每轮移动和新冲突，无关身份不重判 |
| 19.4 | 已通过 | 分批与重启后累计两轮，第三轮无实收 |
| 19.5 | 已通过 | 结束原因随回执保留，新授权另计 |

### [20 停滞、人工冲突与提前结束](../issues/20-progress-stop.md)

[test_identity_corrections](../../../backend/tests/agent_validation/test_identity_corrections.py)、[test_dispatch](../../../backend/tests/agent_validation/test_dispatch.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 20.1 | 修正后复验通过 | 重报同源、反向改判均无新进展 |
| 20.2 | 修正后复验通过 | 解决和排除各实收二次，停止传播 |
| 20.3 | 修正后复验通过 | 取消、改稿、停用和回执不明保留三项初判不写章，仅验执行资格 |
| 20.4 | 已通过 | 取舍与一请求限额各实收一次，未将停止记达标 |

### [21 自主补查与必要证据](../issues/21-autonomous-evidence.md)

[test_identity_inquiry](../../../backend/tests/agent_validation/test_identity_inquiry.py)、[test_identity_corrections](../../../backend/tests/agent_validation/test_identity_corrections.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 21.1 | 已通过 | 全文已见黑衣人对照第三次才收到编号九摘要 |
| 21.2 | 修正后复验通过 | 反馈选择 identity_clues，三请求一工具一修正，章内回读合并 |
| 21.3 | 缺少证据 | 无反馈、错章、重复、反证、改稿、停用已测，缺真实资料权撤回 |
| 21.4 | 修正后复验通过 | 两请求仅发初判，人工追加见47，未用代查或扩额替代 |
| 21.5 | 已通过 | 仅给定章摘要补查，历史 F637 三请求仍受阻 |

### [22 原文提及与临时描述](../issues/22-mentions.md)

[chapterMentions](../../../front/tests/chapterMentions.browser.mjs)、[test_source_mentions](../../../backend/tests/agent_validation/test_source_mentions.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 22.1 | 修正后复验通过 | 老张与临时描述按各自出现位置回读 |
| 22.2 | 已通过 | 刚才说话的人不入长期表，他和自己不列提及 |
| 22.3 | 修正后复验通过 | 多候选分列依据，无所指仍可保存提及 |
| 22.4 | 已通过 | 重复位置分别核对，改名不改原词，失位局部提示 |

### [23 逐处指代与省略主语](../issues/23-reference-resolution.md)

[chapterReferenceReading](../../../front/tests/chapterReferenceReading.browser.mjs)、[test_reference_reading](../../../backend/tests/agent_validation/test_reference_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 23.1 | 修正后复验通过 | 交换解释后两他与扶住分别指向 |
| 23.2 | 修正后复验通过 | 核实授权语境和参与者，未生成事件 |
| 23.3 | 已通过 | 实收后区分来源与确定性，倾向不升级，未新增解释 |
| 23.4 | 修正后复验通过 | 开关注解、复制和保存无正文差异 |

### [24 说话人、听者与叙事视角](../issues/24-dialogue-voices.md)

[chapterReferenceViewpoint](../../../front/tests/chapterReferenceViewpoint.browser.mjs)、[test_reference_viewpoint](../../../backend/tests/agent_validation/test_reference_viewpoint.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 24.1 | 已通过 | 车间外工程师仅被谈论，未列发话或行动 |
| 24.2 | 已通过 | 转述、回忆和旁白按层读取我你 |
| 24.3 | 修正后复验通过 | 纸条第二个我缺内层依据时不继承外层说话人 |
| 24.4 | 已通过 | 正式重读按动作回原句，未验认知 |

### [25 集合、群体与非人物指代](../issues/25-collective-references.md)

[chapterReferenceGroups](../../../front/tests/chapterReferenceGroups.browser.mjs)、[test_reference_reading](../../../backend/tests/agent_validation/test_reference_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 25.1 | 已通过 | 重开区分他们两人与其中一人 |
| 25.2 | 修正后复验通过 | 拒人物冒充群体，保留已知和不明成员 |
| 25.3 | 修正后复验通过 | 两处雾镇以位置区分，物件与生物按各自目标回读 |
| 25.4 | 已通过 | 群体错指未撤独立动作或并人成员 |

### [26 同一身份的多阶段指向](../issues/26-role-references.md)

[chapterRoleReferences](../../../front/tests/chapterRoleReferences.browser.mjs)、[test_reference_submissions](../../../backend/tests/agent_validation/test_reference_submissions.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 26.1 | 修正后复验通过 | 起点10、22伸手回应同身份不同阶段 |
| 26.2 | 修正后复验通过 | 33转身只知身份，错角色标 unsupported_role |
| 26.3 | 已通过 | 同名后手杖仅属老年，未接实际演员图片 |
| 26.4 | 修正后复验通过 | 改名重开只青年和身份已确认，各动作原句未动 |

### [27 注解链与不确定性](../issues/27-reference-evidence.md)

[chapterReferenceChain](../../../front/tests/chapterReferenceChain.browser.mjs)、[test_reference_chain](../../../backend/tests/agent_validation/test_reference_chain.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 27.1 | 修正后复验通过 | 手一滑逐层回到工程师，反证不作正向依据 |
| 27.2 | 修正后复验通过 | 中间未定时末端暂停，断点可见 |
| 27.3 | 修正后复验通过 | 同源不作备用组，独立支持仍有效 |
| 27.4 | 修正后复验通过 | 改稿仅暂停断链一支，旁支可定位 |

### [28 未知、留白与暂不揭示](../issues/28-unknown-intent.md)

[chapterReferenceDisclosure](../../../front/tests/chapterReferenceDisclosure.browser.mjs)、[test_reference_disclosure](../../../backend/tests/agent_validation/test_reference_disclosure.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 28.1 | 修正后复验通过 | 来者未知不增身份，外部候选阻断而独立位置保留 |
| 28.2 | 修正后复验通过 | 没看清不等于留白，明示需有引文 |
| 28.3 | 修正后复验通过 | 林渡与不能露脸两出处分列，未创建第二身份 |
| 28.4 | 已通过 | 截断、解析失败和超额仍未完成，无自动留白 |

### [29 下游发现遗漏只提疑问](../issues/29-one-way-reference.md)

[chapterDownstreamQuestions](../../../front/tests/chapterDownstreamQuestions.browser.mjs)、[test_downstream_questions](../../../backend/tests/agent_validation/test_downstream_questions.py)、[test_source_mentions](../../../backend/tests/agent_validation/test_source_mentions.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 29.1 | 修正后复验通过 | 另一位林先生在下游只留候选、位置和影响 |
| 29.2 | 已通过 | 新称呼只在当处使用，上游表不变 |
| 29.3 | 已通过 | 同样本四类疑问均用一次查证，剩余两轮未动用 |
| 29.4 | 修正后复验通过 | 疑问可定位，暂缓后原判断仍在 |

### [30 关键所指与独立信息放行](../issues/30-required-references.md)

[chapterReferenceUse](../../../front/tests/chapterReferenceUse.browser.mjs)、[test_reference_use](../../../backend/tests/agent_validation/test_reference_use.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 30.1 | 修正后复验通过 | 手机两主体保留，依赖唯一主体的请求等待 |
| 30.2 | 已通过 | 房间陈设独立可用，未知需求拒绝放行 |
| 30.3 | 已通过 | 身份可读，缺阶段或成员不能补默认 |
| 30.4 | 修正后复验通过 | 有据匿名和明示留白可用，无据自动指向被拦 |
| 30.5 | 已通过 | 确认后只解除相关前提，未启动下游 |

### [31 集中待核对与双向定位](../issues/31-review-navigation.md)

[chapterReviewNavigation](../../../front/tests/chapterReviewNavigation.browser.mjs)、[chapterReview](../../../front/tests/chapterReview.browser.mjs)、[chapterTaskRecovery](../../../front/tests/chapterTaskRecovery.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 31.1 | 修正后复验通过 | 选第二处疑问排首位，暂缓后切页仍保留 |
| 31.2 | 修正后复验通过 | 同名检索可展开指代及证据，27 定位断点 |
| 31.3 | 修正后复验通过 | 重叠分类单独打开后可回第二处选区 |
| 31.4 | 缺少证据 | 指定失效任务有返回提示，未证无权账号不会看到同名项 |
| 31.5 | 修正后复验通过 | 跨段返回保留焦点、滚动和未提交范围 |

### [32 单处纠正与作者取舍](../issues/32-correct-reference.md)

[chapterSingleDecision](../../../front/tests/chapterSingleDecision.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 32.1 | 修正后复验通过 | 手改一处后其余自动注解仍可见，选段可新增 |
| 32.2 | 已通过 | 排除不推定另一人，解释、未知、留白和重开分验 |
| 32.3 | 缺少证据 | 解释与自动注解分存，窗口接管阻写，未验真实跨用户撤权 |
| 32.4 | 已通过 | 取消和回看无新增请求，原文可返回 |

### [33 批量指向与撤销](../issues/33-batch-references.md)

[chapterBatchReferences](../../../front/tests/chapterBatchReferences.browser.mjs)、[chapterReview](../../../front/tests/chapterReview.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 33.1 | 修正后复验通过 | 选中后先列可调、冲突与跳过项 |
| 33.2 | 缺少证据 | 取消无写入，旧选择受编辑权约束，跨账号授权未验 |
| 33.3 | 已通过 | GET 核对未选同词及分类用途不变 |
| 33.4 | 修正后复验通过 | 撤销排除后无残留，其他解释保留，同处再改拦截 |

### [34 身份合并与人工保护](../issues/34-identity-merge.md)

[chapterMerge](../../../front/tests/chapterMerge.browser.mjs)、[test_chapter_identity_changes](../../../backend/tests/test_chapter_identity_changes.py)、[test_identity_groups](../../../backend/tests/agent_validation/test_identity_groups.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 34.1 | 修正后复验通过 | 自动清单可预览移动范围，核对已知项目对应 |
| 34.2 | 修正后复验通过 | 多人同场及经第三者绕排除均拒绝 |
| 34.3 | 修正后复验通过 | 合并重读角色移至有效编号，保留原决定及出处 |
| 34.4 | 已通过 | 取消未落半次修改，同名阶段仍分立 |

### [35 身份拆分与重新归属](../issues/35-identity-split.md)

[chapterIdentitySplit](../../../front/tests/chapterIdentitySplit.browser.mjs)、[test_chapter_identity_changes](../../../backend/tests/test_chapter_identity_changes.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 35.1 | 修正后复验通过 | 对照各原句预览少年阶段及项目对应去向 |
| 35.2 | 修正后复验通过 | 按出处分配角色和决定，未明单列 |
| 35.3 | 已通过 | 未分配旧引用不再作为有效目标，拒部分迁移 |
| 35.4 | 已通过 | 取消后值不动，提交重开两身份无额外全文请求 |

### [36 故事角色拆并与归属纠正](../issues/36-role-reassignment.md)

[chapterRoleChanges](../../../front/tests/chapterRoleChanges.browser.mjs)、[test_chapter_identity_changes](../../../backend/tests/test_chapter_identity_changes.py)、[test_chapter_one_shot_tasks](../../../backend/tests/test_chapter_one_shot_tasks.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 36.1 | 缺少证据 | 预览章内引用和制作选择，缺事件状态实例及项目角色默认 |
| 36.2 | 修正后复验通过 | 合并后不再残留两编号，同场动作按唯一依据迁移 |
| 36.3 | 已通过 | 冲突保身份待核阶段，拒绝错属与失效组合 |
| 36.4 | 缺少证据 | 取消及所选图片、分镜草稿已核，缺独立定妆照和项目默认 |

### [37 拆并撤销与过期预览](../issues/37-identity-undo.md)

[chapterIdentities](../../../front/tests/chapterIdentities.browser.mjs)、[chapterIdentitySplit](../../../front/tests/chapterIdentitySplit.browser.mjs)、[chapterMerge](../../../front/tests/chapterMerge.browser.mjs)、[chapterRoleChanges](../../../front/tests/chapterRoleChanges.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 37.1 | 已通过 | 改稿和失去编辑权后旧预览失效 |
| 37.2 | 已通过 | 撤销核对拆并前角色、称谓、引用与决定 |
| 37.3 | 已通过 | 无关手改保留，后续依赖冲突时取消撤销不悬空 |
| 37.4 | 已通过 | 刷新读暂存，正式保存后旧撤销不再生效 |

### [38 身份与故事角色分别确认](../issues/38-confirmation.md)

[chapterConfirmations](../../../front/tests/chapterConfirmations.browser.mjs)、[test_chapter_one_shot_tasks](../../../backend/tests/test_chapter_one_shot_tasks.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 38.1 | 修正后复验通过 | 预览选中清单，重读 effective 与 confirmed 分列 |
| 38.2 | 修正后复验通过 | 确认林渡后青年老年仍可单选 |
| 38.3 | 已通过 | 保留未决不把缺项变为核实 |
| 38.4 | 已通过 | 未选范围与可靠自动注解不被批量确认 |

### [39 本章确认与项目边界](../issues/39-chapter-only.md)

[chapterMerge](../../../front/tests/chapterMerge.browser.mjs)、[test_chapter_project_boundary](../../../backend/tests/agent_validation/test_chapter_project_boundary.py)、[test_story_publication](../../../backend/tests/agent_validation/test_story_publication.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 39.1 | 修正后复验通过 | 重读既有对应，同名及唯一候选不新建关联 |
| 39.2 | 已通过 | 仅保留本章阻同依据追加，授权章内仍可查 |
| 39.3 | 已通过 | 确认范围、项目映射与更新意愿分存，未验实际跨章 |
| 39.4 | 已通过 | 眼镜归属与保管对照未由身份推定拥有 |

### [40 候选校验与局部采用](../issues/40-candidate-validation.md)

[test_reference_submissions](../../../backend/tests/agent_validation/test_reference_submissions.py)、[test_reference_disclosure](../../../backend/tests/agent_validation/test_reference_disclosure.py)、[test_source_mentions](../../../backend/tests/agent_validation/test_source_mentions.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 40.1 | 修正后复验通过 | 未知字段隔离目标，跨批同一规则核对 |
| 40.2 | 修正后复验通过 | 反馈具体位置，撤回后必要缺项仍未完成 |
| 40.3 | 修正后复验通过 | 覆盖单元不抵漏指代，截断仅留独立已验进度 |
| 40.4 | 修正后复验通过 | 外部来者错引仅拦一处，其余三处保留，采用前人工决定优先 |
| 40.5 | 修正后复验通过 | 实收对照核验与生效，38 另查确认，非语义验收 |

### [41 改稿、全文更新与局部补查](../issues/41-reanalysis.md)

[chapterIdentityUpdate](../../../front/tests/chapterIdentityUpdate.browser.mjs)、[test_identity_update](../../../backend/tests/agent_validation/test_identity_update.py)、[test_identity_reading](../../../backend/tests/agent_validation/test_identity_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 41.1 | 修正后复验通过 | 改为林渡的哥哥后实收首尾，解释或相关改判触发复核 |
| 41.2 | 修正后复验通过 | 同文重析实收，改回与折行无新请求，同版首跑第35行失败后原样复验通过 |
| 41.3 | 修正后复验通过 | 可靠平移沿用标识，歧义保留旧摘录待核 |
| 41.4 | 修正后复验通过 | 局部只读获准选段，全章重判须另授权 |
| 41.5 | 修正后复验通过 | 核实撤回与未返回分验，失败不清旧判断 |

### [42 反证处理与确认复用](../issues/42-human-protection.md)

[chapterCounterevidence](../../../front/tests/chapterCounterevidence.browser.mjs)、[test_identity_update](../../../backend/tests/agent_validation/test_identity_update.py)、[test_reference_reading](../../../backend/tests/agent_validation/test_reference_reading.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 42.1 | 修正后复验通过 | 只锁已确认姓名等字段，新提及陌生人仍可采用 |
| 42.2 | 已通过 | 正反出处并列，反证不覆盖人工决定 |
| 42.3 | 修正后复验通过 | 保留原值仍暂停直接依赖，独立署名可用 |
| 42.4 | 修正后复验通过 | 前插灯亮仍复用确认，实质变化与新增冲突重看 |

### [43 分析中续写、停止与重开](../issues/43-draft-task.md)

[chapterReadingLifecycle](../../../front/tests/chapterReadingLifecycle.browser.mjs)、[chapterLateAnalysis](../../../front/tests/chapterLateAnalysis.browser.mjs)、[chapterStopAnalysis](../../../front/tests/chapterStopAnalysis.browser.mjs)、[chapterAnalysis](../../../front/tests/chapterAnalysis.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 43.1 | 缺少证据 | 重开可见原任务，五受理两排队取消三实收，缺真实用户隔离 |
| 43.2 | 已通过 | 离开后找回选区、未交解释、正文与任务 |
| 43.3 | 修正后复验通过 | 取消未定建章409，可靠停止后林渡仍在 |
| 43.4 | 缺少证据 | 迟到未抢焦点，弃稿未复活，缺真实撤权 |
| 43.5 | 缺少证据 | 未存分析未写正式章，实际跨章读取未进入 |

### [44 同文异判断的保存与恢复](../issues/44-history-decisions.md)

[chapterUnderstandingHistory](../../../front/tests/chapterUnderstandingHistory.browser.mjs)、[chapterHistoryReview](../../../front/tests/chapterHistoryReview.browser.mjs)、[test_chapter_history_api](../../../backend/tests/test_chapter_history_api.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 44.1 | 已通过 | 暂存找回确认，自动分析未增历史 |
| 44.2 | 缺少证据 | 同文保存后清已交确认，缺原正式剧本联验 |
| 44.3 | 已通过 | 重输同文未切历史，整条恢复先落本机 |
| 44.4 | 缺少证据 | 恢复按当前依据复核，缺账号、剧本使用方和方案文件联合保护 |
| 44.5 | 缺少证据 | 续写标题保留且无新生成，未验真实跨章 |

### [45 接管及跨设备差异核对](../issues/45-concurrent-decisions.md)

[chapterConflicts](../../../front/tests/chapterConflicts.browser.mjs)、[chapterReceipts](../../../front/tests/chapterReceipts.browser.mjs)、[chapterLateAnalysis](../../../front/tests/chapterLateAnalysis.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 45.1 | 修正后复验通过 | 同文改决定与本地拆分冲突后能对照差异 |
| 45.2 | 已通过 | 接管后旧窗只读，未覆盖新保存 |
| 45.3 | 修正后复验通过 | 放弃过期联动仍保留独立标题 |
| 45.4 | 已通过 | 旧回执重放不清后续输入，重开历史无重复 |

### [46 下游读取与旧依据保护](../issues/46-consumer-eligibility.md)

[chapterHandoff](../../../front/tests/chapterHandoff.browser.mjs)、[test_chapter_handoff](../../../backend/tests/agent_validation/test_chapter_handoff.py)、[test_reference_use](../../../backend/tests/agent_validation/test_reference_use.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 46.1 | 修正后复验通过 | 按给定需求筛选章节 GET，旧出处拒绝 |
| 46.2 | 已通过 | 必要主体等待，明示留白和无关阶段不阻塞 |
| 46.3 | 已通过 | 给定旧采用稿不能套新确认，未执行制作 |
| 46.4 | 已通过 | 普通保存、画布及试拍条件无新增门槛 |
| 46.5 | 修正后复验通过 | 给定直接引用才收到提示，未联验实际剧本与方案 |

### [47 分段、并行与返工对照](../issues/47-workflow-cost.md)

[test_reading_cost](../../../backend/tests/agent_validation/test_reading_cost.py)、[test_identity_batches](../../../backend/tests/agent_validation/test_identity_batches.py)、[test_identity_inquiry](../../../backend/tests/agent_validation/test_identity_inquiry.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 47.1 | 已通过 | 同稿通读一次对照分批三次，均保留并非反证 |
| 47.2 | 已通过 | 串并各四请求两修正，均因轮次停止 |
| 47.3 | 已通过 | 等待与提前各两请求一工具，提前重取一次姓名，人工零 |
| 47.4 | 已通过 | 原票列估算和重复字节，实耗及费用未知，无纯确认 |
| 47.5 | 已通过 | 仅余一次不启动补查，追加与自主分组，不计代查 |

### [48 中断恢复与轮次延续](../issues/48-recovery-limits.md)

[test_identity_inquiry](../../../backend/tests/agent_validation/test_identity_inquiry.py)、[test_identity_corrections](../../../backend/tests/agent_validation/test_identity_corrections.py)、[test_identity_batches](../../../backend/tests/agent_validation/test_identity_batches.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 48.1 | 修正后复验通过 | call-3 接管由双扣修为一工具，采用前无写入 |
| 48.2 | 缺少证据 | 改摘要、解释或人工身份后两实收停止，缺真实账号撤权 |
| 48.3 | 修正后复验通过 | 分批回包与429保留已付进度，追加重送一次生效，第三轮409 |
| 48.4 | 已通过 | 回执不明无重发，成功后迟到取消未撤采用 |
| 48.5 | 已通过 | 中断各点与对照同为三请求一工具一轮，重读林渡、护士 |

### [49 并发决定、接管与迟到复验](../issues/49-mysql-races.md)

[test_mysql_identity_delivery](../../../backend/tests/agent_validation/test_mysql_identity_delivery.py)、[test_mysql_takeover](../../../backend/tests/agent_validation/test_mysql_takeover.py)、[chapterConflicts](../../../front/tests/chapterConflicts.browser.mjs)、[chapterConcurrency](../../../front/tests/chapterConcurrency.mysql.mjs)、[chapterLateAnalysis](../../../front/tests/chapterLateAnalysis.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 49.1 | 已通过 | 双连接等锁后同值复用异值409，恢复丢响应先查 |
| 49.2 | 已通过 | 改决定胜出，拆分保存409后独立标题仍在，未穷举反向 |
| 49.3 | 已通过 | 恢复或人工新增后迟到不采用，撤销执行资格不复活 |
| 49.4 | 修正后复验通过 | 取消按240/75结清，原输出65611不再出现，历史无重复 |

### [50 共享额度与最后一轮争用](../issues/50-mysql-budgets.md)

[test_mysql_identity_budget](../../../backend/tests/agent_validation/test_mysql_identity_budget.py)、[test_mysql_budget](../../../backend/tests/agent_validation/test_mysql_budget.py)、[test_mysql_story_budget](../../../backend/tests/agent_validation/test_mysql_story_budget.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 50.1 | 已通过 | 分类重试与身份查证争第四次，实收四次，触限无新增 |
| 50.2 | 修正后复验通过 | 两线程同时申请最后一轮，合计两修正，接管再改409 |
| 50.3 | 已通过 | 未知保留占用，成功丢响应重放无重发，迟到结清一次 |
| 50.4 | 已通过 | 成功实报对照720/225与竞争960/300，429仅验占用，实耗未验证 |

### [51 三入口与单向交接复验](../issues/51-browser-integration.md)

[chapterUnderstandingJourney](../../../front/tests/chapterUnderstandingJourney.browser.mjs)、[chapterStopAnalysis](../../../front/tests/chapterStopAnalysis.browser.mjs)、[chapterConfirmations](../../../front/tests/chapterConfirmations.browser.mjs)、[chapterHandoff](../../../front/tests/chapterHandoff.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 51.1 | 修正后复验通过 | 三入口实收无废弃海上大火，移除模型仅标题仍建章 |
| 51.2 | 已通过 | 两次镜01，末尾工程师入初判，下游收到林渡林宁 |
| 51.3 | 修正后复验通过 | 四处有倾向，四处对白已确定，陌生人列漏人，身份零修正 |
| 51.4 | 已通过 | 青年与身份单独确认无外发，批选拆并另见33～38，停止恢复见43～44 |
| 51.5 | 修正后复验通过 | 草稿按 draft_id、正式按 task_id 核归属，46 仅给定下游 |

### [52 四十种布局与无障碍操作](../issues/52-layout-acceptance.md)

[chapterUnderstandingLayouts](../../../front/tests/chapterUnderstandingLayouts.browser.mjs)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 52.1 | 已通过 | 十尺寸乘两主题两语言，逐组记录见52 |
| 52.2 | 修正后复验通过 | 补英文清单后可检索同称两人，查看正反证并预览合并 |
| 52.3 | 已通过 | 120 段分别滚动，窄屏返回保留范围与选区 |
| 52.4 | 已通过 | 683 放大、390 跨断点、1440 键盘复制和结果到达，触摸模拟 |
| 52.5 | 已通过 | 029fd0b04 逐组结果与首次失败分列，未测真机 |

### [53 Q64 独立身份评估准备](../issues/53-identity-assessment.md)

[test_identity_scoring](../../../backend/tests/agent_validation/test_identity_scoring.py)

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 53.1 | 已通过 | 四组必需，铜印两等价引文，墙上画排除 |
| 53.2 | 已通过 | 评分表后置，移除反证召回降至2/4 |
| 53.3 | 已通过 | 首判3/5与3/4，修正及重读均4/4，零分母不适用 |
| 53.4 | 已通过 | 提供方、样本、参数、请求、Token、费用及停止须重新授权 |
| 53.5 | 已通过 | 仅合成演练，真实语义未验证，不抵历史80 |

### [54 同版本复验与分阶段交接](../issues/54-acceptance.md)

本页初验及历史记录。

| 项 | 结论 | 实际核对点及边界 |
|---|---|---|
| 54.1 | 已通过 | 联验入口、各阶段证据、故事理解 40 组及 8 个 MySQL 浏览器流程见最终复验 |
| 54.2 | 已通过 | 五类最小集及51反例逐项评分，零分母见53 |
| 54.3 | 缺少证据 | 51 四处无据确定已修正，账号撤权和恢复保护未完整验证 |
| 54.4 | 已通过 | 保留32、F637和80～84，见历史限制 |
| 54.5 | 已通过 | 按原票分列可核实与未知用量，见阶段交接 |
