# 86: 同版并发与恢复复验

**What to build:** 同一版本核实争用双序、取消、撤权、未知回执、迟报与预算，逐项对照允许及禁止动作。（S11 用户故事 96、98、99、101、102、103、104、106、119、120）

**Blocked by:** 65, 68, 69, 72, 74, 75

**Status:** ready-for-agent

**规格对照**　J-01、J-02、J-03、J-04、J-05、J-06、I-04、L-06

**验收边界**　经原公开入口、隔离 MySQL 与文件存储，使用独立窗口或获准会话控制操作顺序。后台走实际 Worker，逐次核对决定、调用、实收及重读，串行不能代签并发。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 操作前固定两入口批准与拒绝、等锁撤权、取消、编辑接管、Worker 重领、工具占用、末笔争用和迟报各自的先后与预期，按两种先后顺序复验关键竞争。
- [ ] 结合任务、业务决定、原输入和实际收件核对生效次数、原目标、合法部分、累计、未结与禁止动作。串行结果、旧副本结算不能充当在线竞争或真实迟报。
- [ ] 复查 S02e.6 的决定变化、预算重领与专项接管，以及 S02e.7 复验范围。每个可重建首败在同版重核原位置和下游，不能稳定触发的分支分别列缺证。

## Comments

从 0ae676aba 开始，快进 7c0528461。两版 backend/app 034895b6e、front/src c7e52bc5a，以下复验入口相同。核对 65 取消、68 逐组决定、69 失权、72 恢复、74 追加、75 停滞，只沿用已证部分。复用已有用例，不改产品及原断言。

固定预期与顺序。两会话双批、批拒、拒批只许首个合法决定，另一组仍可办。先撤权或停止不得续发或采用，先完成保留原事实。先取消再迟报与先实收再取消均不改选片。已发、收件、发布交接交换旧主和新主先后，编辑接管保留手改。工具、修正、请求、必要复核分别交换 a/b 占末笔，后到方不得超发。未知请求不得自动重发，显式许可仅限原调用，迟报只结一次。

**隔离复建**　无 .env，env -i，独立 HOME（浏览器沿用本机 Chrome 启动环境）、TMPDIR、媒体与输出目录。合成数据，回环 MySQL 8.0.39 33686 每节点空库，实际 API、Worker、受控提供方。Node 24 及只读 Python 3.12 依赖。沿 68、65 设置 CANVAS_BROWSER_DATABASE_URL，后端 PYTHONPATH 指向本树 backend，JELLYFISH_TEST_MYSQL_URL 指向新库。仓库根执行下列入口，保留 Vite CSS、动态导入与 Node 弃用提示。

```sh
node front/tests/assistantDecision.mysql.mjs --race
node front/tests/batchProduction.browser.mjs --target-exit
python -m pytest --noconftest -qs --tb=short "backend/tests/agent_validation/$node"
python -m pytest --noconftest -qs --tb=short ".scratch/agent-execution-canvas-assistant/evidence/s02e6_mysql_$case.py"
```

**双端及实收**

- 第 68 票两轮通过。首库 1798540028 两组相反决定均拒绝先到。另库 1798540078 双批 de7c9ed3、批拒 d836c2ce 均批准，拒批 07638283 拒绝。各一份 200 和 409。同号换组或改决定 409，独立天气组仍写入。含初始保存的回执分别 3、3、2，两库各 7 决定、零任务，决定及重放助手实收增量零。不能据此签收收费生成。
- 对照 S02e.6 risk，交换双窗口，未授权均 409。明确原调用后同号双发 202/202、异号争用 202/409，操作 d82a1eeb、4181965f 各只补一笔，已结 1、预占 1、余 142，另一画布未解锁。脚本中旧副本结算不计在线迟报。test_submission_race.py::test_generation_race 另证正式分镜同号并发、丢回执、异稿与异主体冲突，原任务 966c22ce、592b20f8 各一份，合计实收 4，两端累计均 4。两者没有证明同一项收费生成经标准审批和助手同时批准。
- S10b 68.3 原 --target-exit 通过。库 1798540049，开门 ca0868a7 停止后才收编号，原图仍 unknown、删除受阻。天亮重做 57999b9a 取消未确认，关门 bdfea532 远端确认后移除，旧查询返回不复活。四份原运行重读，三份取消无输出。实收依次雨夜、天亮、开门、天亮重做、关门，视频查询 5、取消 2、下载 2，未重复制作。未证远端未知费用。
- S02e.6 authority 等锁撤权实收 0。先停 0，已发再停 1 且仍预占 1，流式停止已结 1，工具先完成 2。审批先失权或不可核验 403/503 仍 pending 修订 1，先提交 200 applied 修订 2。

**第 72 票原失败及下游**

- test_mysql_takeover.py::test_takeover[resume] 第 114 行仍失败。2da8eedb 已成功，实收 2，现有四事件比旧预期多 8～22 林渡递眼镜给阿旧。test_mysql_story_takeover.py::test_resume_edit[before] 和 [after] 通过，3e87d79a、cb5decbc 两序各实收 3，任务与操作各结算 3 请求、2 工具、1 修正、720/225。
- 同文件 test_mysql_takeover.py::test_late_unconfirmed_request 第 153 行仍失败。ff426397 在接管后 chapter_request_unknown，旧进程退出 82，实收 1、HTTP 200，原结果与章节未变，initial.output_tokens 为 0，预期 75，未进入后续明确重试。
- test_mysql_budget.py::test_search_restart[inflight] 通过。另跑 test_extension_during_takeover 第 178 行超时。并发追加同回执，实收 2，1541a453 未知时拒绝重试，旧进程退出 83 后可建 27c3abb3。查库原操作已结输入输出 240/75、未知 22558/65461，子任务累计 480/150、未知 0，剩余请求 0。实际 finished、chapter_budget_exhausted，未见预期 awaiting_source_answer。保留首败交 S02g 核对迟报用量和追加边界。

**接管、取消、额度与审批**

- test_mysql_replay.py::test_replay[lost] 通过，任务原号恢复。test_mysql_canvas_cancel.py::test_cancel_middle_version[False] 及 [True] 各 5 实收，首末成功、中版取消且重放无新增。2ffee35f 非流式迟报结一次 20/5，三版累计 60/15、预占清零。0187db0e 流式保留一笔预占。S02e.6 takeover 已发、收件和发布前三处同进程及跨进程交换先后 12 组通过。旧提问、正文和预演未进入新问题，原操作均结 2、余 142，手改保留。
- S02e.7 在树根启动 graph66.py 导入路径断言失败，按原说明改在 backend 运行 `python -m pytest --noconftest -qs ../.scratch/agent-execution-cutover/evidence/graph66.py` 通过。82bc8477，读卡、委派、预演、提问各一次，包含专项收件、答复和审批重启，实收 6，applied 修订 2。
- canvas_mysql_delegation.py 实际专项 6 轮通过，每轮主答及专项各一笔。请求和输出均收尾、节拍各先占一次，请求已用 1 在途 1 可用 0，输出已用 100 在途 65536 可用 0。两轮必要审看均实收，未证探索先占。test_mysql_storyboard_last.py::test_last_repair 交换 a、b，requests、tools、corrections、review 共 8 过，分别实收 3、8、8、8，后到方均未夺取额度。
- S02e.6 decisions 第 128 行自动资格为假，S02e.7 mysql_decisions.py 原第 129 行等待复核超时，均只收 3 笔。第 24 票禁止视频提示词局改自动批准。保留独立反例，在 backend 临时 SQLite 执行 `python -m pytest -q 'tests/test_canvas_assistant_edit_api.py::test_auto_approval_follows_user_words_and_preserves_conflicts[prompt]'` 通过，原指令自动审批 409，无复核且修订不变。仅调整 mysql_decisions.py 的获准竞争样本为明确修改选中文本卡正文，锁等待、回执、版本和实收断言不变。复核中拒绝 8af1637b、先拒绝 49a1b25e、复核中改稿 27388fc9、先批准 e629391b 分别实收 4、3、4、4。前三项自动审批 409，末项人工拒绝 409，重放仅一次审计和一次写入。
- S02e.7 lab_mysql_reclaim.py 12 组通过。发送、响应、发布三位置，同进程和跨进程各两序。旧工具响应在换主后先回 2808ac58、9baffa52，接管先结束 ead0306d、4d12a3a7。每组原轮只收 2，工具 1，输入输出 40/10，结清后预占零，原任务保留取消，后问未夹带旧答，未复现重复外发。
- S02e.6 decisions 另以临时副本按上述文本卡替换四处（content.text、card_text、把这张卡的正文改为缓慢推近、直接读取卡 text）。首次收集缺 s02e6_mysql_admission，补原 evidence 到 PYTHONPATH 后通过。另一组人工拒绝后两组 pending/rejected，实收 3，复核 unavailable。双答与追加各两序通过，自动与人工双序分别 rejected、applied。原历史脚本未改。

86.1～86.3 均部分。未把各单项拼成同一助手目标下的全排列。缺标准与助手共同收费审批、同请求所有取消位置、换图与纯布局叠加接管、停滞后选择性重开，未跑 S02e.7 全矩阵。未扩展业务入口或修改任务、Worker、迁移、模型、OpenAPI。S01b 沿画布、会话、决定、任务、操作与原运行关联，不读 Trace。仅调整测试，git diff --check 通过，未跑全量。
