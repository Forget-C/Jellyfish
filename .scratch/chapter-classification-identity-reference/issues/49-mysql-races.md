# 49: 并发决定、接管与迟到复验

**What to build:** 经隔离 MySQL 复验并发人工调整、重放、接管、取消和迟到写入，核对最终内容。（S06c 用户故事 84、89、92、96、97、98、99、100、103）

**Blocked by:** 45, 48

**Status:** ready-for-agent

**验收边界**　同一公开路径配独立隔离 MySQL、实际 Worker 与本地受控提供方。用合成资料核对真实交错、实收、回执与重读。通过章节编辑与公开任务接口，分别安排同一编辑者的双窗口和不同设备会话。使用无交错组对照。

- [x] 证明两处请求在受理、核对或写入期间实际发生交错。重复受理和同标识同输入重放复用原结果，同标识异输入被拒，成功响应丢失后先核实。
- [x] 一处只修改决定，另一处同时合并、拆分、撤销、确认或正式保存。过期选择需重新核对，联动改动共同成败，独立修改不丢。
- [x] 接管、取消和恢复与迟到结果竞争时，按当时有效权限和依据写入。旧窗口或失效任务不能复活授权、清理新输入或覆盖新决定。
- [x] 核对受理记录、最终回执、提供方实收、业务回读、正式记录及重开内容。无重复采用、重复扣减或重复历史，未实际制造的竞争标为未验证。

## Comments

- 从 f0df11333 建树，已核对 45、48，先后同步 506134210 和 8d5a9bfe5。无 backend/.env，清空环境后使用隔离工作树依赖、实际 Worker、合成章节和回环受控提供方。Docker 缓存 mysql:8.0.39，127.0.0.1:33149，/var/lib/mysql 使用 768 MiB tmpfs。每个节点新建独立空库 jellyfish_check_49*。MySQL 行锁与 performance_schema 只调度时序和核实两个不同连接同时等待，业务判定全部使用公开响应。
- 初次测试把 PATCH 回执与 GET 逐字段比较，画布数量分别为 null 和 0。改为回执与回执比较，再核对版本及 GET 重读。随后在身份请求已实收、返回前取消，复现输出 75 的回包结算后任务仍显示 65611。取消分支原先直接拒绝回包，65536 预留与实用量并存。现仅对仍由同一 Worker 执行、状态在途且已有原文分析回包的请求按实结算，立即停止，不给重试留下本次模型输出。未知回执与旧执行者限制不变。
- backend 下使用独立 JELLYFISH_TEST_MYSQL_URL 和 `.venv/bin/python -m pytest --noconftest -q`，逐个运行 tests/agent_validation/test_mysql_identity_delivery.py 的 control、duplicate、restore、manual、cancel，修复后和同步 42 后均 5/5。对照单次受理，其余四组两请求共同等锁，一份新受理一份复用，异输入 409。模型收到同一正文一次，任务与操作各记一请求、240 输入、75 输出，无残留预留。终态重放仍是原任务。对照和重复受理组保存后各新增一份历史，取消不写入，历史恢复和新增人工身份后迟到结果不能采用，原保存回执、历史与重读内容相符。
- 同目录 test_mysql_takeover.py 的 test_takeover[cancel]、test_takeover[revoke]、test_late_unconfirmed_request 各独立 MySQL 通过。旧进程恢复不能复活撤销的授权。接管后原响应未知先停止，响应晚到不改原终态，明确重试复用实收，仍只有一次请求。另在独立 SQLite 回归 test_identity_corrections.py -k interrupted，4 通过。
- 浏览器用 Node 24.22.1、Chrome、CANVAS_TEST_PYTHON 指向 backend/.venv/bin/python，CANVAS_BROWSER_DATABASE_URL 分别指向独立 Docker MySQL，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。以只替换端口为 15149 / 18149 和输出前缀的临时副本执行 `node front/tests/<脚本>`。chapterConflicts.browser.mjs 两独立会话同时等锁，仅加「同一人」决定成功，另一会话拆分保存 409。重开核对两侧、放弃整组过期调整仍保留独立标题。重新预览保存后同一浏览器第二窗口接管，原回执晚到与重放不清新输入、不多记历史，同标识改标题 409。chapterConcurrency.mysql.mjs 另验取消、历史恢复后成功响应丢失、刷新先查回执、输入保留及旧请求重放。chapterLateAnalysis.browser.mjs 另验实收后接管，旧结果保留原稿归属，重开和建章保留续写。三组均通过。
- 本票只实测上述竞争方向。未逐一制造撤销、确认及反向抢锁的全部排列，独立会话只代表设备会话，未验证真实登录账号与撤权。保留 S06b 缺口。未做布局、真实语义或真实用户数据验证，不涉及接口变更。
- 同步 42 后复验 chapterConflicts.browser.mjs、chapterConcurrency.mysql.mjs 均通过。根目录 `pnpm --dir front run typecheck` 及 backend 下 `uv run --no-sync pylint app` 通过，Pylint 10.00/10。首次 Pylint 缓存写入受限，复验将缓存移到本票临时目录。浏览器仍有既有动态导入和依赖警告。git diff --check 通过。
