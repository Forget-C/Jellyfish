# S02e.2 修复版路径复验

集成工作树 /private/tmp/jellyfish-s02e2，4cbf8db2c0c4a7046f672a17e0f9ffd14aace93d，backend/app 树 e56b0b812d05dfc356cd8b214668dc2372cbdf51，实际进程指纹 3313c1b6eca0b289f1f766700332fa01096feb287b843a86e6e43620c5cfaa0a。沿用 .scratch/agent-execution-adapters/evidence/47.md 的初态、默认租户、本地文字模型、合成输入及独立 SQLite，工作树无 .env。清空继承环境，临时 HOME 与 TMPDIR，Python 3.12，所有提供方仅回环 HTTP。后台使用真实 Worker，普通聊天仅 API。无生产改动、真实业务数据或外部模型。架构、全量及 MySQL 见另组。

## 重放

- V1 在 backend 以 python -m pytest -p no:cacheprovider --noconftest -qs 执行 tests/agent_execution 和 01.md 列出的旧抽样 67 项，489 通过，1.79 秒。含原 22 组和集成反例 14 项。抽取 fdd7249ff 的 task_budget.effective_capacity，限额、已结、预占和申请各取 0～4，625 组与本版返回值一致。
- A 从原文精简入口绑定合成章，60e4889c 原样重送同号，异稿冲突，预占一次，实收一次，正文“雨停了。”及说明“保留天气转折。”核验通过，结算 120 / 30，章和历史重读不变。b1115ed5 最后一次仍成功，f67ccea7 预占回滚实收零。复用 review-fix.md 同应用树的 simplification_retries 七组九笔，格式及技术重试各两笔，围栏、坏 JSON、缺说明、取消和停用各一笔。精简获准模型修复未进入。
- B 走原正式章全章 46 字入口、合并工程师身份、Deep Agents、Middleware、Skill、工具与正式采用。f2d0b654 单次错误候选，未决 [1,0,0]，目标未完成，物品乙未采用，保留两条独立关系。000c39be 首交正确，请求 / 工具 / 修正为 2 / 1 / 0，输入输出估算 50476 / 1670。051a101e 缺工程师，按实收诊断触发“眼镜属于”查证。工具命中与第三次模型实收核对后才定向修改，计 3 / 3 / 1，估算 79664 / 1945。采用回执与正式章重读一致，人工决定不变。查证和修正仅说明受控模型能够执行对应动作。
- C 3792b673 普通聊天 stream / weather，202，实收一次五工具声明，rain 到 rainfall，四事件与末条快照重读、重送一致，无 Task。复用 review-fix.md 同应用树实验室专项 90 通过、1 项 MySQL 参数跳过，回环流式、嵌套和压缩 14 通过。重叠节点不累加。已外发未决不重发，结算后工具回执写入前中断可按原记录恢复，读图工具独立计次仍未验证。

## 与固定起点 202b7220f 的单次对照

沿用 01.md 与 47.md 的测量方式。backend 以项目 Python、PYTHONPATH=. 运行 /private/tmp/t47-check/measure.py。A 未绑章 run_case('success') 含 Worker 冷启动，B endpoint('target') 单次错交，C 独立 lab_stream.py 的 weather 两段间隔 300 ms。各一次实收。左右分别为接入前与修复版。

|路径|请求字节|全库写增量 / 事件|紧凑进展字节|查回秒|首段秒|API / Worker RSS KiB|
|---|---|---|---|---|---|---|
|A 5c90393f|1545 → 1564|4 / 3 → 7 / 3|无 → 1406|2.377 → 3.104|非流式|361904 / 246128 → 364688 / 246800|
|B 957fd76f|18989 → 22579|6 / 3 → 8 / 3|无 → 504|2.007 → 2.385|非流式|365040 / 242608 → 364400 / 249120|
|C 3792b673|3387 → 3406|8 / 4 → 9 / 4|无 → 1952|0.458 → 0.594|0.119 → 0.203|368656 / 无 → 370880 / 无|

B 默认工具和方法增加输入 3590 字节，旧版整次拒绝，本版保留独立成果，交付量不同。写增量来自 SQLite 文件头变更计数差，包含预占、可靠保存与结算，不能分摊到单表。C 首段多 84 ms，A 冷启动多 727 ms，三组均比基线慢。并行回归和单点轮询不足以解释时延归因或推断稳定趋势。RSS 仅主进程结束单点。单轮样本没有后续上下文重发或工具复用机会。缺接入前宿主内部读取计数，保留第 47 票第 3 项缺口。不得据此签收真实语义、F637、历史票或后续批次。

## 复跑入口和总数

- backend 串行执行 python -m tests.agent_validation.simplification_ 前缀加 dispatch、receipt、eligibility、usage、rejections、unsent、interruptions、recovery 八个模块，各退出 0。edfbd9ac 已收到未保存实收 1，84bd0714 已预占实收 0，但无可用未发送证明，两者均 dispatch_unknown。61f76988 已收待核、862a0c04 已核、7e9267c3 终态均实收 1，重领或查回成功。
- 组合执行 72 通过，595.11 秒。含一次 C 单轮成本重放，其余为 B。沿用 44.md 的主动查证、程序代查、方法重读、停滞与接管区分。运行期间集成树保持 4cbf8db2c，未改仓库。

~~~bash
python -m pytest -p no:cacheprovider --noconftest -qs tests/agent_validation/{lab_stream,test_handover_baseline,test_chapter_replay,test_source_scope,test_feedback_search,test_default_stagnation,test_correction_stop,test_chapter_methods,test_last_opportunity,test_chapter_adoption,test_revision_progress,test_reanalysis}.py
~~~
