# S02e.3 独立审查与修复复验

基线 76c63029f，独立分支 jf-e3-reviewfix。下列两节保留原审查意见，静态推演及行号对应修复前版本。复验采用规格已确认的公开入口、独立临时 SQLite、实际 API 与 Worker、合成输入、受控回环 HTTP 提供方和 Chrome。使用无 .env 的临时工作树，复用项目虚拟环境、前端依赖、Node 24，各进程独立端口。未启用旧实验选择。未动业务数据、未调用真实模型、未制作媒体。

## Standards

明确违规

1. `front/src/pages/aiStudio/chapter/components/AnalysisQuestion.tsx:33–37,52–68`。提交时仅给确认按钮设 `confirmLoading={busy}`，`onCancel={() => setPending(undefined)}` 仍允许关闭。慢请求期间取消再遇到提交失败，异常分支只弹错误，重新打开时又清空答复、额度和选择。违反 `docs/development/standards/frontend-interactions.md:13`「失败保留选择和输入」。提交期间阻止关闭或按事项 ID 保留并恢复未提交内容，覆盖慢请求期间退出后失败的场景。
2. `front/tests/question.mjs:16,69–79` 只在 1440×900 下提交文字答复并检查成功结果。`.scratch/agent-execution-chapter-analysis/evidence/38.md:24` 也说明批准等路径只在任务层验证。未见新增审批弹窗的窄屏、主题切换、键盘焦点及提交失败恢复验收，未满足 `docs/development/standards/frontend-interactions.md:14` 确认入口验收要求。应补足页面层验证，尤其是有多行追加额度的情况。
3. `backend/app/api/v1/routes/studio/chapters.py:862–865` 新增受理元数据，接口注释仍只有「主动分析已保存的原文，按授权范围更新」。该接口也接收 `decision` 来答复、批准或停止原任务（见 `AnalysisQuestion.tsx:46–55`），调用方不能据此区分创建和接续。按 `docs/development/standards/development.md`「代码规范」第 5 条，修改公共接口时同步注释说明职责及必要的返回值，并同步生成客户端说明。

判断项

4. 可能的 Duplicated Code。新文件 `front/tests/{question,redoChapter,crossStage}.mjs:7–20` 及 `front/tests/firstChapter.mjs:9–22` 反复出现 `server: { host: '127.0.0.1', port: 0, proxy: { '/api': api } }`、`browser = await chromium.launch({ headless: true, channel: 'chrome' })` 与相同的浏览器环境初始化和退出清理。可共用一个负责创建及释放隔离浏览器环境的测试辅助函数，保留每个场景的独立断言。

仅静态审查，未运行构建或测试。范围为 84d3d6fc1 至 76c63029f 的合并基准差异，无未跟踪文件。

## Spec

静态审查 84d3d6fc1 至 76c63029f 的合并基线差异、提交记录及未跟踪文件（无），对照 .scratch/agent-execution-chapter-analysis/spec.md、01～60 票及同版汇总和相关分票证据。以下是代码路径推演的复现步骤，本次未重跑受控环境。

### 实现偏差

1. **高 · 事实专项的 8 次额度会流入普通任务。** spec.md:284–288「常规章节分析任务 | 3」「剧情事实专项任务 | 8」「每个动作同时满足任务、智能操作、步骤、分工、业务硬限制和模型单次能力。」第 42 票。先完成一次低消耗的 story_facts，再按当前版本以 classification 和 followup.intent=revise 关联原任务，让分类有四次请求的工作量。backend/app/services/one_shot_tasks.py:160–177 允许范围改变后关联，backend/app/services/task_service.py:259–266 直接复用父任务全部限制，backend/app/services/directing/task_budget.py:221–230 据此把本次上限也设为 8。旧累计虽保留，仍可越过常规任务的 3 次限制。应同时应用新范围的上限与原约束。第 14 票的首次分析转分类同为 3 次，无法检出此差异。

2. **高 · 重复计费确认没有区分事实目标。** spec.md:200「相同范围的未知外发仍须单独核实」，第 14 票「批准仅适用于明确范围」，spec.md:231「区分允许阅读的依据与允许提交的事实目标」。对同稿的事实片段 A 发起分析并让提供方收件后断开，再选另一片段 B 或改为整章，以原任务号、reanalyze_with_new_budget 及 accept_duplicate_charge=true 重提。backend/app/services/chapters/analysis_scope.py:66–68 把事实阅读区间设为全章，tasks.py:452–456 另存 fact_target。backend/app/services/one_shot_tasks.py:206–222 只比较调用归属、原文和阅读区间，因而会认可不同目标的确认。应把事实对象或片段纳入风险核对。第 14 票只覆盖了异文等情况。

3. **中 · 综合分析可为已达标的提交额外发请求。** spec.md:257「没有必要为宣布结束额外请求模型。」在 full 的第一个回包用 submit_events 交付完整单句、无候选关系、无未决的事件，确保 candidate_book.py:36–45 的 can_finish(None) 返回真。backend/app/services/chapters/source_agent.py:373–383 仅在 edit_event 显式 final 或余额耗尽时提前结束，余量充足则在 414 继续发送。431–438 在确认回包截断时甚至再次要求仅返回 done。对照将余额限为一次，同一提交可直接结束。应按已核实的结束条件直接收尾，保留有待办的真实复核。第 39 票受控验收走剧情事实的另一个推进路径。

### 部分实现

4. **中 · 长文受理预估没有覆盖草稿，正式章页面也未展示。** spec.md:110「我希望在长文受理前了解必要分段、复核和可处理范围」，:298「受理前结合原文结构、授权区间、必要分段、跨段判断和最小交付工作量评估输入、输出及请求余量。」用第 42 票四段样本分别从新建稿和正式章发起 first。backend/app/services/chapters/source_execution.py:70–75 只为正式章根任务 first/full 计算预估，草稿到 analysis_segments.py:211–223 才分段。backend/app/api/v1/routes/studio/chapters.py:853、864–865 仅正式章在受理后返回 meta，front/src/pages/aiStudio/chapter/components/ChapterRawTextEditorDrawer.tsx:1344–1367、1402–1403 仅读 data 后跟踪任务。两条页面路径均无法在受理前获知预计需 5 次、默认仅 3 次的缺口。第 42 票的正式章 API 结果不能证明创作者已看到预估。

### 范围

未发现有明确依据的越界开发。章节执行断点归 execution_progress.chapter，旧实验选择退出。第 41 票的首句补交与独立复核有受控记录。自主取得此前不可见证据、双判同错的语义改进归 S06g，第 49 票实际拍摄联验归 S02e.4，均未作为本批缺陷。

## 修复与复验

提交 5bddf079a、21c53fd89、75ce6f406。Python 命令从 backend 运行，使用 .venv/bin/python。受控测试命令前缀为 `python -m pytest --noconftest -q --tb=short`，文件位于 tests/agent_validation。保留分票的原记录与未覆盖范围。

### Standards

1. [答复页](../../../front/src/pages/aiStudio/chapter/components/AnalysisQuestion.tsx)首次失败为慢请求期间按 Esc，弹窗剩余 0 个，连同外层章节抽屉一同关闭。只锁弹窗取消仍会触发外层退出。现阻止冒泡，提交中锁选项、金额和答复，阻止取消、关闭和遮罩退出，正常退出恢复入口焦点。重试时保留原问题和内容。
2. [浏览器脚本](../../../front/tests/question.mjs)经 `python -m tests.agent_validation.question_browser`。只在提交时延迟并中断一次浏览器网络，失败后核对选择及输入，重试经真实受理。初次键盘退出未还焦，改到下一帧还焦。联跑一次恢复后无法定位提交按钮，补明确无障碍名称再跑三组通过。a37d0b6c 其他窗口解决后过期答复 409，实收 2。34eef6de 答复“林渡本人”，失败恢复后仅一条有效决定，实收 3。9deec4f8 将任务及操作请求同时收紧为 1，查证后逐项显示两层各 +1 与费用未知，批准后两层实收各 2，一次批准。沿用 chapterOutlineLayouts 的 10 种视口，mist、solid 和中英文交叉 40 组合，检查明细、对话框水平范围、提交可达、Enter、Tab、Esc 和焦点归还。375×768 提交追加失败重试。未遍历各资源与语言的所有失败组合。
3. [正式章及草稿接口](../../../backend/app/api/v1/routes/studio/chapters.py)补任务创建、decision 接续及分段预估说明。已有 8000 端口未使用，从隔离 127.0.0.1:51759 的 /openapi.json 取得规范，核对新增字段与 decision 说明后运行 `pnpm --dir front run openapi:gen`，清除生成器末尾空行差异，仅两种请求与 StudioChaptersService 有变动。
4. [共享夹具](../../../front/tests/chapterBrowser.mjs)统一独立 Vite 缓存、回环代理、Chrome 上下文与退出清理，保留各场景独立断言。分别运行 `python -m tests.agent_validation.first_chapter_browser`、redo_browser、cross_stage_browser、question_browser 及 long_browser。首次分析、重做、跨专项、待答及长稿各场景均已通过。Vite 原有嵌套 CSS、动态导入与 Node 弃用提示未阻断。

### Spec

1. [事实与分类切换](../../../backend/tests/agent_validation/test_fact_targets.py)用公开分类、身份准备“阿旧出场。灯亮。”，片段事实先实收 1。按最新版本 revise 切分类原回执为 8，修后 TaskService 逐项取当前范围和继承约束中较严值，追加决定沿用原执行账本。分类交付实收 1，两层累计 2。另安排三次查证及一次交付，首测误将累计上限当作新增上限，实际原事实 1 加分类 2，两层已用 3、任务余 0，第四笔未外发。用例固定这一更严的累计约束。
2. 提供方收到 [5,8) 后断开，用相同全文但 [8,11) 重提首次误获 201。重复费用确认补核专项和事实目标后，另一片段、整章均 409，无新实收。原目标明确批准后仅新增一次。同文同读区间无法替代同一提交目标。
3. [综合分析](../../../backend/tests/agent_validation/test_reanalysis.py)对“雨停了。”一次 submit_events 完整核验，初测实收 2，修后 1，正式重读一致。取消截断后单为 done 追加请求。沿用 can_finish(None)，关系问题、未决依赖、需复核、缺覆盖、丢失关系与需明确判定的候选关系仍阻止直接完成。提交或修正声明 final=false 时保留后续判断。首次改动使已有身份可解析的提问用例提前交付，该脚本需显式保留下一步提问。test_reanalysis.py、test_decision.py、test_finish.py 选取 reanalysis、resolved、answer[answer]、exhausted、intent、open_judgment、conflict，10 通过。关联未知重试与独立重做同样省掉一次结束请求，保留原调用待核、累计及正式采用断言。
4. [长文受理测试](../../../backend/tests/agent_validation/test_long_admission.py)首测两类请求因缺少 review_segments 返回 422，页面初测新稿直接 201。[页面复验](../../../front/tests/longChapter.mjs)使用 `python -m tests.agent_validation.long_browser`。两类页面均先提交 review_segments=true，分段时在权限、版本、模型及范围校验后，TaskService 登记前返回 409 REVIEW_SOURCE_SEGMENTS。未创建任务、未进入执行预占或外发。页面可返回编辑，确认后按同号、原范围提交，重新校验并冻结计划，仍受每次实际请求准入控制。字段非必填，原 API 调用方可直接受理。适用首次和整章独立操作，关联重试不重建计划。

   甲乙丙丁每段 6000 字加句号，4 段含跨段复核预计 5 次、上限 3，输出下限 72024，任务请求与输出均不足。页面显示预计第 1 至 18003 字，取消重开仍无任务。正式受理时提示信封含动态计时，首测输入估计相差 8 字节，改核对两次均包含原文成本与其他计划项一致。受理元数据与最终任务回执逐项相等。新稿 fd1f2577 触限，正式章 35ff9271 初测因等待人工而未直接终结，补走拒绝追加后终结。各实收 3，逐段原文与前三段一致，[18003,24004) 未处理、跨段复核待办，正式章无新增分类。预估不保证实际交付。

### 其他回归

- `python -m pytest -q --tb=short tests/test_chapter_context_cost.py` 原 6 项失败，旧模型替身断言 full/update 无可用工具。改为核对与 first 相同的五项工具能力，保留单次实收、无工具反馈、授权原文与所指等成本和业务断言，6 项通过。
- 长文、章节接入、首次、追加和长文恢复合跑在修复中途跨版，35 通过、7 失败。修正关系完成后固定请求结束确认会多申请 1 次，改为只申请下一步实际交付，任务与操作由 5 次降至 4 次，修正仍为 1。普通补交组进一步收紧任务请求至 2，部分批准组只收紧工具至 3，先批请求再批工具，保留不足时不得发出的断言。test_extension.py 按 resume、ordinary、partial、stale、reject、stop、cancel、revoke 复验 9 通过。
- 75ce6f406 上 test_fact_targets.py、test_reanalysis.py、test_long_admission.py 和 test_independent_redo.py 同跑 20 通过。首次 Pylint 分数 10 但报两处 R0916，提取目标与受理条件后 `UV_PROJECT_ENVIRONMENT=/Users/extreme/Projects/github.com/jellyfish/backend/.venv uv run --frozen --no-sync pylint app` 无消息，10.00/10，退出 0。根目录 `pnpm --dir front run typecheck` 退出 0。
- test_batches.py 及 test_owner_correction.py 定向初跑 5 失败。原脚本为已核清提交继续等待确认、重放或第三次请求中断。已核清组改验单次直接完整采用，确需后续复核及接管的脚本显式标记阶段提交。复跑 7 通过、1 失败。foreign_read 额外传任务标识，已在工具准入被拒，旧脚本仍期待候选业务层响应。改为核对无权访问或参数无效，只有首个合法工具计次。该项与 test_chapter_adoption.py 的 SQLite 组复跑 6 通过。
- 59 票并行实测 75ce6f406 上 manual-verified-2、manual-chapter-committed 断点均到达，原试验需核对第二笔收到的工具反馈，但首交核清后实收 1。a00875954 将 test_mysql_chapter_race.py、test_mysql_out_of_order.py 及 test_chapter_adoption.py 标为阶段提交，保留实收、反馈、原权限、顺序与采用断言。MySQL 同版结论另见第 59 票复跑，本次独立审查未自行执行 MySQL 或全量测试。
- 仅在合成数据、受控本地提供方下验证。未验证真实模型质量、多用户真实账号、部署和真实费用。旧实验选择、相邻划分及语义质量的历史限制仍按原分票保留。

### 集成 36f2e662d 后的 S02a 复审

在 jf-e3-reviewfix2 的 backend 执行 `.venv/bin/python -m pytest --noconftest -q --tb=short`，下列文件除架构组外均在 tests/agent_validation。使用合成章节、隔离数据库与回环提供方。批次有重叠，修复期间的跨版结果分列，不作为最终全量。

- test_source_scope.py::test_duplicate_submission_returns_same_receipt、test_finish.py、tests/architecture/test_execution_boundaries.py 首轮 6 失败、38 通过。首交已核清会直接停止，重复提交缺实收。旧 E 组开关与固定额度已退出。已删除的 decide invoke 留有多余许可。10c4de4ab 仅删该许可。bc6e28c6d 明确重复提交、重放、独立复核和并行完成首交为阶段提交。完整 source_scope、chapter_replay、finish、架构组中途跑 60 通过，剩余重放、截断和无效工具 3 失败。
- test_first_diagnosis.py、test_last_opportunity.py 与 test_retry.py::test_retry_rebuilds_progress 初跑 14 通过，独立复核缺实收。test_extension.py、test_source_resume.py、test_chapter_completion.py、test_chapter_replay.py 合跑 30 通过、1 跳过、旧版重放 1 失败。重放、独立复核两文件及 test_finish.py::test_error_after_stage 修正后 8 通过。跨任务引用准入拒绝不计有效工具，保留 3 次模型请求与错误反馈检查。额外 MySQL sibling_calls 由第 59 票代理复核，合成任务在冻结章节依据后初始化执行进展，58b0f403d 实收 2 并正式采用，三类并行未决调用均阻断整体完成。
- 8fd968385 修复已核验后补查截断仅留下预算的问题。在截断回包进入候选簿前中止，既有独立事件可交付，中止阶段标为未完成。未改首交截断分拆或预算授权。首轮组合再跑 43 通过，仅新增无缺项组因无 pending_relations 键失败。兼容空集合省略后 test_truncated 复跑 1 通过，两种分支均实收 2，正式回读仅有原 4 件、未完成且说明截断，缺项保留 [[1,0,2]]。同生产代码 pylint app 10.00/10、退出 0。
- test_batches.py、test_decision.py、test_chapter_entry.py 所在批次 34 通过，stop 和 reject 两例旧断言期待失败。3497bf384 按已核验独立事件正式采用的契约复验 2 通过。核对结果与等待期间已核验集合及章节回读相等，目标未完成，无待答，无新增请求，重试和过期答复仍拒绝。未另跑全量或真实模型。
