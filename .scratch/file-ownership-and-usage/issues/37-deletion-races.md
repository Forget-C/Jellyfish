# 37: 删除竞争联验

**What to build:** 确认后新增归属、隐藏引用或任务，验证两种提交顺序均不留失效引用。（S12a 用户故事 66、67、68、69、70、71）

**Blocked by:** 30, 31

**Status:** ready-for-agent

**验收边界**　对照规格交错第 5 组。沿用公开 API、隔离后端、隔离 MySQL 与隔离对象存储，仅用可丢弃样本。涉及执行时用实际 Worker 和本地受控提供方。

- [x] 在原件删除预览后、受理前分别新增项目归属、隐藏引用或任务依赖，旧确认不能扩大到新影响，受保护原件仍可由合法使用方取用。
- [x] 让实际使用先成立，再受理删除。核对写入和删除双方的结果，保护真实引用，不向受限主体暴露其他使用者。
- [x] 让删除先受理，再提交新使用。核对不可新增绑定、下载或取材，失败端保留输入，不出现已保存的失效依赖。
- [x] 对照取消、失权及失败，核对正式重读、隔离存储原件、独立副本及相邻租户内容。分别记录真实交错、未进入和待 S12b 联验项。

## Comments

- 基线 `286efe621`，含 `303f00319`、30、31、36。沿用 Testing Decisions 第 5 组及 Chromium 公开操作，受控主体、合成 PNG、隔离 MySQL 8.0.39 和 MinIO。日志目录 `/private/tmp/s12a-env/t37.Q1QhKJ`。仅抽取 36 的双连接计时和桶清单到共用测试助手，未改业务。
- 41 复跑按 `backend/tests/support/file_media_access.py` 启动新隔离实例。设置同一两位尾号的 S12A_FRONT、S12A_API 和该实例 SYNTH_GRANTS，另设 S12A_PYTHON 指向含 boto3 的解释器。Worker 未启动时，用 Node 22 依次单跑 `node front/tests/fileOwnershipRace.mysql.mjs`、`node front/tests/fileDeletionState.mysql.mjs`、`node front/tests/fileDeletion.mysql.mjs`、`node front/tests/fileDeletionRace.mysql.mjs`。最后一个打印 start worker 后 90 秒内在同环境 backend 运行 `python -m app.task_worker`。实际任务使用脚本启动的回环提供方。每轮须核对两个独立请求都进入、实际结果及窗口，时序不符或未重叠不能计入。
- 初次 c6a0cf09 误用全局资格，项目删除应核对 deletion_project_id。f94766c9 场所重名先返 409，改用独立名称。c42867bd 异租户对象未计租户目录，按实际目录核对。59e61935 预览按钮名称多写扩展名，改为显示名。29 脚本 1048d9bc 与新增样本并跑时重开找不到首屏原件，单跑 903f30fe 通过。36 的 2bb8eb8f 通过。31 的 29c104df 经独立浏览器受理后，原选图提交失败仍保留简介，重选、保存和重开通过，本次该脚本停在 pending 核对。
- 正式样本 f00b77da，详见 run5.log。default 管理员上传，各件初始仅归 A，详情确认 A 可删。下表为单调时钟毫秒，窗口从请求写完至收到响应头，按未取整值计算重叠，不推断内部事务顺序。

| 原件与操作 | 左端窗口、状态 | 右端窗口、状态 | 重叠 |
| --- | --- | --- | --- |
| 702593d8 加 B、删 A 原件 | 457.89–524.09 200 | 470.87–595.18 409 | 53.22 |
| 46f4b8dc 删除、加 B | 805.80–878.78 200 | 816.84–883.42 410 | 61.94 |
| dd4fa90e 写场所、删除 | 1049.84–1083.99 201 | 1060.91–1123.03 409 | 23.08 |
| 68e2f2a9 删除、写场所 | 1237.79–1287.42 200 | 1250.54–1290.86 410 | 36.88 |
| 1bed7359 提交画布运行、删除 | 3885.86–3952.55 200 | 3896.34–3929.92 409 | 33.57 |

- 加入后重读 AB，已写场所仍指向原件，失败场所 404。先受理的两件下载 410，取 46f4b8dc 保存画布 422 INVALID_MEDIA_FILE，重读文档未变。Chromium 对 9e788e95 取消后可下载，再打开确认后加入 B 并写入 B 场所，旧确认失败，刷新仅能移除。仅 A operate 的 operator 看不到 B 或场所位置，撤权后删 403、下载 404，管理员仍可重读 B 引用。这组按顺序执行。
- 1bed7359 删除预览后保存画布并提交运行，回执与输入位置同为任务 2982952f，queued 时提供方零请求，真实 Worker 启动后收到一次，running 时再删 409，任务成功。Worker 前上述六件、独立封面 630f8c65 和 other 租户 09aad9d8 均在桶内，之后八件中仅两件受理原件消失且详情 deleted，其余下载字节一致。
- 未单独制造无画布引用的任务锁竞争，先删时旧输入已被保存入口挡住，未进入任务提交。隐藏场所需先加 B，无法分离两种保护。未覆盖真实账号、所有草稿或 S12b 完整释放及空间回收。
- 29 的两条超时在本次容器专库 jellyfish_check_t37 迁移后用 `python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_lifecycle.py -k real_database_commit --log-cli-level=INFO` 复现。check.log 中两次回环请求均先收到 503。原用例覆盖 get_db 返回 runtime.sessions() 的租户会话，策略实例与 get_tenant_db 当前装配不一致，提交等待点未进入。临时副本 test_control.py 改该来源为 runtime.maintenance() 后同两项通过，见 control.log。对照等待的是外层会话，不能证明业务事务提交时序，未修改既有用例，未见当前删除锁导致超时的证据。
- 前端快照 pnpm run typecheck 通过。未改后端，未跑全量。已停止本票 Worker、服务和两个容器。
- 同步 4a50a6a86 仅新增 34 证据和独立脚本，本票执行路径未变。
