# 08: 退役操作与升级读取

**What to build:** 维护者可辨认旧记录为什么仍需读取，并能定位任何可能重新发起退役操作的入口。（S02g.1 用户故事 2、6、22、32、54）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　按 01 的版本只读核对历史、调用者及升级时的字段语义，重点核对易遗漏入口 7、9、10。不执行升级。

**规格对照**　A-01、A-03

- [x] 逐项核对 directing_design、directing_review、directing_review_revision 的旧结果展示及新提交、重试、恢复、审批、工具和自动触发。仍有可执行路径时记录风险与 S02g.6 复核责任。
- [x] 单列 canvas_auto_check 的历史用途和实际发起情况。允许查看旧记录不能推导出允许执行，未知版本不得据此回落到当前实现。
- [x] 分别追溯画布退役、审批承接、反射读取、初始化、正式升级、人物恢复保护、固定迁移头、重入及并行变更。区分历史修订旧列与当前运行调用方。
- [x] 交接 S02g.2 同次切换需核对的字段、展示与筛选条件、版本映射依据及未知项。保留旧标识、历史解释和原始记录，不改列、不恢复入口。

## Comments

### A-01、A-03 · 固定版 be7f84d9e 只读核对完成

沿用 01 分母。以下服务路径相对 backend/app/services。旧路由退出的依据是 backend/tests/directing/test_retired_routes.py 的路由用例。directing/task_query.py:15–35 按项目、目标和成功状态解释结果，保留以下历史含义，不能保证旧结构仍能通过当前校验或存在专项展示页面。

| 旧键 | 成功结果及读取方 | 发起与联动风险 |
| --- | --- | --- |
| `directing_design` | design / SceneDesign，directing/ai.py:439 校验采用来源 | ai.py:389–426 的 submit_ai 可组装，未找到传此键的调用、工具、审批或自动触发 |
| `directing_review` | review / ReviewPacket，production.py:332、store.py:261、review_revision.py:231 核对原任务 | directing/production.py:289–321 按请求查重复或提交。review_revision.py:422 应用修改并编译后，缺 review_task_id 会自动提交复审。未找到外部 apply_revision、工具或审批调用 |
| `directing_review_revision` | revision / ReviewRevisionCandidate，另从快照读取 revision_request 和 revision_application，应用见 review_revision.py:364 | 同文件 generate_revision:280 和 preview_revision:333 分别走模型与人工预览提交。未找到外部调用、审批、工具或自动发起。内部继续应用可能触发上一行 |

三者均在 task_service.py 的 TASK_KINDS。retry:428–536 在发起人、权限、退役阶段、终态等检查后可复制 source.kind 再 submit，业务准入由调用方负责。现有调用集中在章节、分镜及外貌回执，未发现三者专门重试。../task_worker.py:276 的文本领取集合与 :884 的导演分派仍含三者，修改方案还有 :1047 专项分支。符合条件的排队旧记录仍有执行风险，不能保证中断任务可恢复。S02g.6 需逐键验证拒绝新建、重试和重新领取，封住内部预览及复审联动后再退出分派。

`canvas_auto_check` 是旧验收写入者，独立于在用 canvas_check。列表 task_queries.py:176 排除它，按 ID 的 results:386–430 仍经 task_visibility.task_reads 判权，未见同等排除。未发现活动提交、审批、工具或自动触发。它不在 TASK_KINDS，常规提交、复制再提交和上述领取均无此键，不据此新增恢复支持。

### 升级与 S02g.2 同次切换

- backend/alembic/versions/68e14fd0c209 初建 tasks.kind 为非空 String(64)。generation_canvas/retirement_upgrade.py:92–165 反射旧表，按 kind、status、target_id、input_snapshot、result、stage 找活动写入和退役候选。人工验收切换时两种验收的 queued/running 都阻塞，终态候选限分镜范围，可更新阶段、错误及草稿关联。核对 b8609b703fee、102f9e98e9cf、11e1045dec38 导入的检查与升级函数，保留修订当时的旧列。
- generation_canvas/approval_upgrade.py:69–79、236–256 反射 tasks，按节点 task_id、kind、provider_task_id、status、stage、error_code 保护无供应商编号的运行中或特定中断图像及视频，保留 submission_unknown，已同步时跳过。expire_legacy_canvas_approvals 仅查到 test_canvas_approval_upgrade.py 调用，未见正式迁移调用。运行时 assistant_generation.py 另用旧请求标识查回及过期检查，不能据此认定历史升级已执行。
- backend/init_db.py 与正式 app/scripts/migrate_database.py 共用 upgrade(head)，非空无版本拒绝，空库走完整链。固定头 c09b62000001 合并 c05b12000002 与 c09b59000001。app/scripts/character_recovery.py:22–26 核验数据库、服务器和唯一修订，影响 character_image_retirement 与 character_release。保留旧恢复计划的版本保护。新头分别复查 backend/tests/test_{retirement_scope,execution_preflight,rollback_deltas,upgrade_reentry}.py 与 front/tests/{characterParity.mysql,sharedAssetCutover.mysql,checkRecovery,characterInventory.mysql}.mjs。重入需对照直接升级与中断重跑后的引用、保留、退役及释放结果。
- 运行时同步查 Task.kind、TASK_KINDS、Worker、结果解释、权限、状态事件、文件及来源。保留 film/task_status.py 的 task_kind、列表状态/目标/项目筛选和前端 TaskHistory.tsx、TaskCenter.tsx 的 taskKind 与标题回退。task_queries.py:619 的 operation_key 依赖 agent_output_version，后者是输出版本，不能反推操作版本。按原键、来源修订、目标及快照契约建立明确映射，保留原记录与历史展示，无法判定或未知版本拒绝执行。
- 只读比较 be7f84d9e...各分支的 backend/alembic、app/scripts（backend 下）、init_db.py 和 sql。S11 83bbcb7e5 新增 aa1101000001 接 c09b62000001，待合并核对固定头、助手授权及发起。S12b 48b933ab9、S10b 5d43d027c 在上述目录无差异，仍待联合复验文件保护、未知回执和远端重入。未签收并行变更。

复核用 `git grep -nE 'directing_(design|review)|canvas_auto_check|AUTO_CHECK_DISPATCH|submit_review\(|generate_revision\(|preview_revision\(|apply_revision\(|\.retry\(|expire_legacy_canvas_approvals|c09b62000001' be7f84d9e -- backend front`，结合上述调用位置。仅静态盘点，未执行升级、测试或访问业务数据。
