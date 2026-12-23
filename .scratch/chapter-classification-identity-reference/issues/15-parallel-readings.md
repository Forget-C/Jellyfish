# 15: 分类与身份独立执行

**What to build:** 两项先后或并行均可保留独立成果，分类完成或失败都不能代替全文身份判断。（S06c 用户故事 18、19、23、25、26、36、67、91）

**Blocked by:** 08, 10

**Status:** ready-for-agent

**验收边界**　沿用 S02a 入口和 S02b 的公开任务、隔离库、实际 Worker、Deep Agents、Skill、工具与本地受控提供方做 V2，核对实收、反馈、回执及业务回读。沿用 S02c 的操作总额度和任务约束，控制两个专项的先后顺序及局部失败。

- [x] 原文单元就绪后分别让分类先结束、身份先结束及二者并行。核对实际受理、提供方实收与章节重读，两项无需互等完整成果。
- [x] 全文身份无需等待分类清单。仅改变分类或让分类失败时，原稿中混在拍摄说明与场记中的身份依据仍进入许可范围内的全文判断。
- [x] 分类已完整但刻意漏掉关键身份时，身份缺口仍可见。身份失败不清理有效分类，两项都不能把对方失败改报为无新增。
- [x] 在相同输入与合法结果下，完成次序不改变实际生效的独立成果。共享依据不重复计作新增证据，不要求再调一次模型汇总。

## Comments

- 基线 124d47247，08 和 10 已验收。公开任务先复现并行受理返回 409 task_target_busy。允许两个专项后又复现分类先交付导致身份回执 applied=false，同时返回时 SQLite 丢失一份结果。现在只允许不同专项、明确另行授权的操作并行。反例证明在途任务派生 revise 曾返回 201，现与同专项重复提交一起拒绝。两项各受原操作与任务额度限制，没有调整额度或追加汇总。
- 身份核验忽略自动分类变化，继续比较正文、人工许可、解释和已有身份。交付在锁内重读后合并。草稿串行时曾分别丢失身份清单和分类完成标记，现按相同草稿、原文和分类接续。通过第 10 票已有的 previous_task_id 和保存回执完成，不增加接口字段。
- 无 .env 的独立工作树，清空环境后仅传 PATH、HOME，在 backend 用 .venv/bin/python -m pytest。tests/agent_validation/test_independent_readings.py 首轮 8 通过。受控 V2 经公开 API、临时 SQLite、实际 Worker、Deep Agents 和本地提供方。并行组等两次请求都实收，再分别让分类先回、身份先回和同时释放。每组均只发两次请求，章节只有一个完整分类和一个身份，原句没有成为额外证据。两个串行顺序经草稿建章重读。分类 HTTP 400、身份 HTTP 400 和身份无据空清单三组各三次请求，包含一次 search_source 工具反馈，均读到场记和拍摄限制，失败回执与另一项已采用结果并存。
- 23a3dc519 上 tests/agent_validation/{test_independent_readings,test_classification_gaps}.py 和 tests/{test_chapter_one_shot_tasks,test_chapter_history_api}.py 共 124 通过，2 项独立 MySQL 跳过。uv run --no-sync pylint app 10.00。同步 9b13d5f6e 时合并第 13 票的 clue_project，复现先分类后身份草稿建章因未核对该授权字段返回 409，按实际项目归属补齐校验。
- 合并修复后 tests/agent_validation/{test_independent_readings,test_identity_clues}.py 11 通过，uv run --no-sync pylint app 10.00。未改前端及对外契约，未跑 TypeScript、浏览器和 MySQL 专项。此处并行指正式章公开任务与真实 Worker 的同时执行，草稿为串行后保存。无据空清单可检出，未验证真实模型能否召回未知对象。未验证同一共享操作下的额度争用。
