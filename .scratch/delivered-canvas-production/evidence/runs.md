# 固定产品版逐轮复建样本

[同版判定](final.md) · [原验](../acceptance.md)

产品 196a9a3f0，脚本版本逐轮列出。按 [S09b 71](../../shooting-plan-canvas-delivery/issues/71-handoff.md) 逐轮新空库、独立存储及本地受控端，入口前缀为 `node front/tests/`。交付、运行、任务为终态记录，含准备和独立试拍。末采五项依次为分析、媒体、视频查询、视频取回、验收，可能早于最后一次请求，? 表示无值。异常列仅为日志提示，未归因。

| 组 | 脚本版本 | 入口 | 交付 / 运行 / 任务 | 节点终态 | 有摘要 / 原件 | 末采五项 | 退出与提示 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | 196a9a3f0 | `planShot.browser.mjs --paired-video` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 02 | 196a9a3f0 | `planShot.browser.mjs --produce-still` | 1 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / ? / ? / 0 | PASS - |
| 03 | 196a9a3f0 | `deliveryScope.browser.mjs --prepare-mixed` | 1 / 0 / 5 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 04a | 196a9a3f0 | `planCastingDelivery.mysql.mjs --produce` | 1 / 1 / 3 | succeeded 1 | 1 / 1 | 1 / 2 / ? / ? / 0 | PASS - |
| 04b | 196a9a3f0 | `planCastingDelivery.mysql.mjs --produce --library` | 1 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / ? / ? / 0 | PASS - |
| 05 | 196a9a3f0 | `deliveryScope.browser.mjs --shoot-mixed` | 1 / 1 / 6 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 06 | 196a9a3f0 | `batchProduction.browser.mjs` | 3 / 5 / 6 | succeeded 5 | 5 / 5 | 1 / 5 / 5 / 5 / 0 | PASS - |
| 07 | 196a9a3f0 | `deliveryScope.browser.mjs --script-copy` | 2 / 2 / 8 | succeeded 2 | 2 / 2 | 2 / 2 / 2 / 2 / 0 | PASS - |
| 08 | 196a9a3f0 | `planShot.browser.mjs --lost-delivery` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 09 | 196a9a3f0 | `planShot.browser.mjs --produce-stunt` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 2 / 2 / 0 | PASS CancelledError,SAWarning,Traceback |
| 10a | 196a9a3f0 | `planShot.browser.mjs --produce-subjects` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 10b | 196a9a3f0 | `planShot.browser.mjs --produce-subjects --distinct` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS CancelledError,SAWarning,Traceback |
| 11 | 196a9a3f0 | `planCastingDelivery.mysql.mjs --namesakes` | 1 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 3 / ? / ? / 0 | PASS CancelledError,SAWarning,Traceback |
| 12 | 196a9a3f0 | `planCastingDelivery.mysql.mjs --withdraw` | 5 / 8 / 10 | succeeded 8 | 8 / 8 | 1 / 9 / ? / ? / 0 | PASS CancelledError,SAWarning,Traceback |
| 13 | 196a9a3f0 | `planCastingDelivery.mysql.mjs --exit-source --library` | 1 / 6 / 7 | succeeded 6 | 6 / 6 | 1 / 6 / ? / ? / 0 | PASS Internal Server Error,CancelledError,SAWarning,Traceback |
| 14a | 196a9a3f0 | `planCastingDelivery.mysql.mjs --window` | 2 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 3 / ? / ? / 0 | PASS - |
| 14b | 196a9a3f0 | `planCastingDelivery.mysql.mjs --window --library` | 2 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / ? / ? / 0 | PASS - |
| 15 | 196a9a3f0 | `deliveryScope.browser.mjs --prompt-choice` | 1 / 0 / 5 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 16 | 196a9a3f0 | `deliveryScope.browser.mjs --late-prompt` | 1 / 1 / 6 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 17 | 196a9a3f0 | `batchProduction.browser.mjs --dynamic` | 3 / 8 / 9 | succeeded 8 | 8 / 8 | 1 / 8 / 8 / 8 / 0 | PASS - |
| 18 | 196a9a3f0 | `planShot.browser.mjs --rename-references` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 19 | 196a9a3f0 | `planShot.browser.mjs --effective-settings` | 1 / 3 / 4 | succeeded 3 | 4 / 4 | 1 / 3 / 2 / 2 / 0 | PASS CancelledError,SAWarning,Traceback |
| 20a | 196a9a3f0 | `planShot.browser.mjs --video-omissions` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 20b | 196a9a3f0 | `planShot.browser.mjs --check-bridge` | 1 / 0 / 1 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 21a | 196a9a3f0 | `planShot.browser.mjs --produce-still --compare-entries` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / ? / ? / 0 | PASS - |
| 21b | 196a9a3f0 | `planShot.browser.mjs --paired-video --compare-entries` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS CancelledError,SAWarning,Traceback |
| 22 | 196a9a3f0 | `batchProduction.browser.mjs --selection` | 1 / 3 / 4 | succeeded 3 | 5 / 5 | 1 / 3 / 2 / 2 / 0 | PASS - |
| 23 | 196a9a3f0 | `batchProduction.browser.mjs --subset` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 2 / 2 / 0 | PASS CancelledError,SAWarning,Traceback |
| 24 | 196a9a3f0 | `batchProduction.browser.mjs --usage` | 1 / 5 / 6 | succeeded 5 | 7 / 7 | 1 / 5 / 4 / 4 / 0 | PASS CancelledError,SAWarning,Traceback |
| 25a | 196a9a3f0 | `planShot.browser.mjs --save-first=single` | 1 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / ? / ? / 0 | PASS - |
| 25b | 196a9a3f0 | `planShot.browser.mjs --save-first=control` | 1 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / ? / ? / 0 | PASS CancelledError,SAWarning,Traceback |
| 26 | 196a9a3f0 | `batchProduction.browser.mjs --queue` | 1 / 4 / 6 | succeeded 4 | 4 / 4 | 1 / 4 / 3 / 3 / 0 | PASS CancelledError,SAWarning,Traceback |
| 27 | 196a9a3f0 | `planShot.browser.mjs --paired-video --race-card` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 28 | 196a9a3f0 | `batchProduction.browser.mjs --lost-runs` | 1 / 4 / 5 | succeeded 4 | 4 / 4 | 1 / 4 / 4 / 4 / 0 | PASS CancelledError,SAWarning,Traceback |
| 29 | 196a9a3f0 | `batchProduction.browser.mjs --worker-restart` | 1 / 4 / 5 | succeeded 2、failed 2 | 2 / 2 | 1 / 3 / 4 / 2 / 0 | PASS - |
| 30 | 196a9a3f0 | `batchProduction.browser.mjs --external-unknown` | 1 / 3 / 4 | succeeded 2、cancelled 1 | 2 / 2 | 1 / 3 / 4 / 2 / 0 | PASS - |
| 31a | 196a9a3f0 | `planShot.browser.mjs --paired-video --archive-recovery` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 4 / 3 / 0 | PASS - |
| 31b | 196a9a3f0 | `planShot.browser.mjs --produce-still --archive-recovery` | 1 / 2 / 3 | failed 2 | 1 / 1 | 1 / 2 / ? / ? / 0 | PASS - |
| 32 | 196a9a3f0 | `batchProduction.browser.mjs --cancellation` | 1 / 7 / 8 | cancelled 5、succeeded 2 | 2 / 2 | 1 / 6 / 3 / 2 / 0 | PASS - |
| 33 | 196a9a3f0 | `planShot.browser.mjs --manual-seven` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 34 | 196a9a3f0 | `planShot.browser.mjs --pending-frame` | 1 / 1 / 4 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 35 | 196a9a3f0 | `planShot.browser.mjs --frame-versions` | 1 / 7 / 10 | succeeded 6、failed 1 | 6 / 6 | 1 / 7 / 6 / 6 / 0 | PASS - |
| 36 | 196a9a3f0 | `planShot.browser.mjs --replace-frame` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 37 | 196a9a3f0 | `batchProduction.browser.mjs --publication` | 1 / 6 / 7 | succeeded 6 | 6 / 6 | 1 / 6 / 3 / 3 / 0 | PASS CancelledError,SAWarning,Traceback |
| 38 | 196a9a3f0 | `planShot.browser.mjs --actual-continuity` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 39 | 196a9a3f0 | `planShot.browser.mjs --redeliver-trial` | 6 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 40 | 196a9a3f0 | `planCastingDelivery.mysql.mjs --linked` | 3 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 3 / ? / ? / 0 | PASS - |
| 41 | 196a9a3f0 | `deliveryScope.browser.mjs --keep-camera` | 6 / 0 / 1 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 42 | 196a9a3f0 | `batchProduction.browser.mjs --ownership` | 1 / 4 / 5 | succeeded 4 | 4 / 4 | 1 / 4 / 4 / 4 / 0 | PASS - |
| 43a | 196a9a3f0 | `planShot.browser.mjs --undo-delivery` | 7 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 43b | 196a9a3f0 | `planCastingDelivery.mysql.mjs --undo-linked` | 4 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 3 / ? / ? / 0 | PASS Internal Server Error,Traceback |
| 44 | 196a9a3f0 | `planShot.browser.mjs --produce-still --compare-position` | 1 / 3 / 4 | succeeded 2、failed 1 | 5 / 5 | 1 / 3 / ? / ? / 0 | PASS - |
| 45 | 196a9a3f0 | `planShot.browser.mjs --five-versions` | 1 / 7 / 9 | succeeded 7 | 7 / 7 | 1 / 7 / 7 / 7 / 1 | PASS - |
| 46 | 196a9a3f0 | `planShot.browser.mjs --sync-selection` | 1 / 7 / 10 | failed 1、succeeded 6 | 6 / 6 | 1 / 7 / 6 / 6 / 0 | PASS - |
| 47a | 196a9a3f0 | `planShot.browser.mjs --official-whole` | 1 / 4 / 5 | succeeded 4 | 4 / 4 | 1 / 4 / 4 / 4 / 0 | PASS - |
| 47b | 196a9a3f0 | `planShot.browser.mjs --official-range` | 1 / 6 / 7 | succeeded 6 | 6 / 6 | 1 / 6 / 6 / 6 / 0 | PASS - |
| 48 | 196a9a3f0 | `planShot.browser.mjs --paired-playback` | 1 / 2 / 3 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 49 | 196a9a3f0 | `planShot.browser.mjs --paired-video --review-media` | 1 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS - |
| 50 | 196a9a3f0 | `deliveryScope.browser.mjs --original-scope` | 1 / 1 / 6 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS CancelledError,SAWarning,Traceback |
| 51 | 196a9a3f0 | `planShot.browser.mjs --original-bytes` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 52 | 196a9a3f0 | `deliveryScope.browser.mjs --original-sheet` | 1 / 1 / 6 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 53 | 196a9a3f0 | `deliveryScope.browser.mjs --original-claim` | 1 / 1 / 6 | succeeded 1 | 1 / 1 | 1 / 1 / 1 / 1 / 0 | PASS - |
| 54 | 196a9a3f0 | `planShot.browser.mjs --paired-updates` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS - |
| 55 | 196a9a3f0 | `planShot.browser.mjs --five-versions --history-check` | 1 / 5 / 7 | succeeded 5 | 5 / 5 | 1 / 5 / 5 / 5 / 1 | PASS - |
| 56 | 196a9a3f0 | `planShot.browser.mjs --five-versions --history-check --replace-check` | 1 / 5 / 8 | succeeded 5 | 5 / 5 | 1 / 5 / 5 / 5 / 2 | PASS - |
| 57 | 196a9a3f0 | `planShot.browser.mjs --five-versions --segment-check` | 1 / 7 / 14 | succeeded 7 | 7 / 7 | 1 / 7 / 7 / 7 / 6 | PASS - |
| 58 | 196a9a3f0 | `planShot.browser.mjs --five-versions --judgment-check` | 1 / 7 / 9 | succeeded 7 | 7 / 7 | 1 / 7 / 7 / 7 / 1 | PASS - |
| 59 | 196a9a3f0 | `planShot.browser.mjs --five-versions --judgment-check --optimize-check` | 1 / 7 / 9 | succeeded 7 | 7 / 7 | 1 / 7 / 7 / 7 / 1 | PASS - |
| 60 | 196a9a3f0 | `planShot.browser.mjs --five-versions --judgment-check --redo-check` | 1 / 8 / 11 | succeeded 8 | 8 / 8 | 1 / 8 / 8 / 8 / 2 | PASS - |
| 61 | 196a9a3f0 | `planShot.browser.mjs --protect-segments` | 2 / 2 / 4 | succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 1 | PASS - |
| 62 | 196a9a3f0 | `planContinuityDelivery.browser.mjs --close-saving` | 3 / 0 / 1 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 63 | 196a9a3f0 | `planShot.browser.mjs --retry-conflict` | 4 / 0 / 2 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 64 | 196a9a3f0 | `planShot.browser.mjs --paired-video --access-check` | 1 / 4 / 5 | failed 2、succeeded 2 | 2 / 2 | 1 / 2 / 2 / 2 / 0 | PASS CancelledError,SAWarning,Traceback |
| 65 | 196a9a3f0 | `planShot.browser.mjs --paired-video --after-access` | 1 / 5 / 6 | succeeded 3、failed 2 | 4 / 4 | 1 / 5 / 5 / 4 / 0 | PASS - |
| 66 | 196a9a3f0 | `planShot.browser.mjs --original-race` | 1 / 1 / 2 | succeeded 1 | 1 / 1 | 1 / 1 / ? / ? / 0 | PASS - |
| 67 | 196a9a3f0 | `batchProduction.browser.mjs --queue-file` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 4 / 3 / 0 | PASS - |
| 68 | 196a9a3f0 | `batchProduction.browser.mjs --target-exit` | 1 / 5 / 6 | cancelled 3、succeeded 2 | 2 / 2 | 1 / 5 / 5 / 2 / 0 | PASS - |
| 69 | 196a9a3f0 | `planShot.browser.mjs --reopen-production` | 1 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 3 / 3 / 0 | PASS CancelledError,SAWarning,Traceback |
| 70 | 196a9a3f0 | `planShot.browser.mjs --corridor-first --desktop-production` | 1 / 9 / 12 | succeeded 9 | 9 / 9 | 1 / 9 / 8 / 8 / 2 | PASS CancelledError,SAWarning,Traceback |
| 71a | 196a9a3f0 | `planShot.browser.mjs --narrow-delivery --touch --delivery-layout=767,800,mist,en-US` | 3 / 0 / 1 | — | 0 / 0 | 1 / 0 / ? / ? / 0 | PASS - |
| 71b | 196a9a3f0 | `planShot.browser.mjs --narrow-production` | 1 / 9 / 12 | succeeded 9 | 9 / 9 | 1 / 9 / 8 / 8 / 2 | PASS CancelledError,SAWarning,Traceback |
| 72 | 196a9a3f0 | `planShot.browser.mjs --corridor-first` | 1 / 9 / 12 | succeeded 9 | 9 / 9 | 1 / 9 / 8 / 8 / 2 | PASS CancelledError,SAWarning,Traceback |
| 73 | 196a9a3f0 | `deliveryScope.browser.mjs --resume-production` | 3 / 3 / 9 | succeeded 3 | 3 / 3 | 2 / 3 / 3 / 3 / 0 | PASS - |
| 74a | 196a9a3f0 | `planCastingDelivery.mysql.mjs --casting-journey` | 2 / 3 / 5 | succeeded 3 | 3 / 3 | 1 / 4 / 2 / 2 / 0 | PASS - |
| 74b | 196a9a3f0 | `planCastingDelivery.mysql.mjs --casting-journey --library` | 2 / 3 / 4 | succeeded 3 | 3 / 3 | 1 / 3 / 2 / 2 / 0 | PASS - |
| 75 | 196a9a3f0 | `planShot.browser.mjs --resume-resegment` | 2 / 3 / 5 | succeeded 3 | 3 / 3 | 1 / 3 / 6 / 4 / 1 | PASS - |

## 原件与引用

每轮按运行节点关联任务的输出 file_id 去重。每个文件按“文件前缀（任务输入引用行数）”列出，缺摘要标 ＊。输入行取全库 task_inputs，不代表选片、隐含引用、下载或实际外发次数。摘要只说明清理前可读，不证明应保留项全部存在。独立试拍、重跑、引用和相同内容另计，合计不作为保存率。无输出用 —。

| 组 | 原件 |
| --- | --- |
| 01 | 96ac385c（0）、cc5c8f8f（0） |
| 02 | 11125b6e（0） |
| 03 | — |
| 04a | bb2647d2（0） |
| 04b | 48c57478（0） |
| 05 | b62a87ac（0） |
| 06 | 1c9a02d0（0）、47017158（0）、4baa8cb1（0）、9888a7d2（0）、9ebcd85f（0） |
| 07 | 2ece9b03（0）、587835f5（0） |
| 08 | 8e812c65（0）、b54d7aa6（0） |
| 09 | 375bc519（0）、53206e3d（0）、c0f8c7d3（0） |
| 10a | 1e2c5d76（0）、e1c69ea8（0） |
| 10b | 81ea4851（0）、a80bfb5e（0） |
| 11 | 549d0e88（0）、76391ce8（0） |
| 12 | 1f3df0c7（0）、3993aad1（0）、3e49a324（0）、9a025ea0（0）、9f90704a（0）、a5e6fdb3（0）、b04509c0（0）、cf79bc81（0） |
| 13 | 030902c6（0）、4824cab6（0）、4cf9da68（0）、a0cea2a4（0）、c1d87e54（0）、d132610d（0） |
| 14a | 4af182d7（0）、f9798c34（0） |
| 14b | 5be3832b（0）、83505c5b（0） |
| 15 | — |
| 16 | e3d31bf4（0） |
| 17 | 486e1d21（0）、6f3e316f（0）、769c0a21（0）、8f442163（0）、b4807c6a（0）、d2acfb93（0）、d4df9d8b（0）、e89d2121（0） |
| 18 | 57cb79d2（0）、d766d0ab（0） |
| 19 | 3c1b3ac3（0）、5d86ed15（0）、721a4942（0）、fdf35441（0） |
| 20a | acf82db8（0）、f7e24cd4（0） |
| 20b | — |
| 21a | 241dad2a（0）、ace00f47（0） |
| 21b | 343e3d0e（0）、8f8a9cdb（0）、f2aa0b2b（0） |
| 22 | 37abf08b（0）、7ef7f697（0）、bde6d6ae（0）、bf09f896（0）、d8f090cb（0） |
| 23 | 48514e8e（0）、4d34ca63（0）、59d1dbf9（0） |
| 24 | 0c2e0974（0）、493a143b（0）、777b9bbc（0）、a6cd8ab5（0）、aa11df64（0）、c7dee6da（0）、ec7909a4（0） |
| 25a | a40ac2a8（0） |
| 25b | 561f86cd（0） |
| 26 | 7c43a3ab（1）、8e142199（2）、a95cef06（0）、e4959a19（0） |
| 27 | 2383bf3a（0）、ba733a46（0）、e34fcd7d（0） |
| 28 | 3cb09860（0）、79dfca6c（0）、7f151d3a（0）、c5213b4c（0） |
| 29 | 613c6044（0）、9c15e636（0） |
| 30 | 673be23b（0）、793757dd（0） |
| 31a | 0eda6bdc（0）、5c06a01a（0） |
| 31b | 596e7d6c（0） |
| 32 | c5b61b9a（0）、efb3179a（0） |
| 33 | 5f16f1cc（0）、61fb2b99（0）、7cf6c66a（0） |
| 34 | f5c87337（2） |
| 35 | 27638d9b（1）、3757d79b（0）、58fd0f5d（1）、b09c8dfb（0）、c141aaf0（0）、e17ddfd4（0） |
| 36 | 24a875ba（0）、ba26cac4（0）、bd579f0a（0） |
| 37 | 0ae5fda8（0）、40896b11（0）、9d5948ef（0）、b62b0a1c（0）、bebc398f（0）、ece560ce（0） |
| 38 | 5c7680d6（0）、7197dd58（0）、8ec240eb（0） |
| 39 | 9bdda9b3（0） |
| 40 | 10fe46f5（0）、e89400a5（0） |
| 41 | — |
| 42 | 7a7d2230（0）、d2ba69eb（0）、ebc47b40（0）、f88e9d4b（0） |
| 43a | a981bc51（0） |
| 43b | 49796492（0）、aaa1634b（0） |
| 44 | 25aa525c（0）、3237b33b（0）、412b8d7a（0）、aba1f55f（0）、fefe250f（0） |
| 45 | 270238c2（1）、69eededf（0）、8187822f（0）、bade5e21（0）、cff75a9c（0）、d57f933c（0）、f49172d4（0） |
| 46 | 344e5667（1）、50b0f26b（0）、6f395f27（1）、b40ab499（0）、cdf32d6e（0）、d168ff19（0） |
| 47a | 70d0cc57（0）、8e1ffed9（0）、995290f0（0）、dce6bfa9（0） |
| 47b | 3857f6b1（0）、6f468f68（0）、71f9c5b8（0）、8d3be083（0）、c5555cd2（0）、eee11ec4（0） |
| 48 | 43d7fe25（0）、79d6222c（0） |
| 49 | 3ff539d0（1）、449bb6e9（0） |
| 50 | 81332c45（0） |
| 51 | 13db26fa（0）、21bfecf8（0）、4613cda1（0） |
| 52 | c7fde1ef（0） |
| 53 | 1a12e464（0） |
| 54 | 30d7e0c6（0）、3d52dd27（0）、4b71267b（0） |
| 55 | 4314a04b（0）、a3a2fe96（0）、a581f874（0）、b5c7d478（1）、ffa88a93（0） |
| 56 | 95d7fd03（1）、a4567675（0）、ad5baeed（0）、ce04bb40（1）、f4eae865（0） |
| 57 | 11bcb60a（0）、1863e61f（1）、25ec2e07（0）、6347bcca（0）、797c0e6a（3）、dbef3a0c（4）、e75b9e8d（0） |
| 58 | 008f161c（0）、6b1ab096（0）、7258e747（0）、a6c3b079（0）、ee116693（0）、f44851cb（0）、f79aeedb（1） |
| 59 | 1b83a1dc（0）、44f74191（0）、7b9a7828（0）、aa6152ee（0）、b2979a2e（0）、b982b597（0）、d50b7a52（1） |
| 60 | 13ca1699（1）、61b7a367（0）、804fd43e（0）、8e734e69（0）、ab36b712（1）、d24aa98d（0）、eaaa4280（0）、f9e6d94f（1） |
| 61 | 367d47fa（1）、e13d34b9（0） |
| 62 | — |
| 63 | — |
| 64 | 1fcbc989（0）、950bdc9e（0） |
| 65 | cced7218（0）、cefcb579（0）、d7a6d5d6（0）、f19cc02d（0） |
| 66 | 4bca9d12（0） |
| 67 | 15c1f835（0）、7ce9febf（0）、95886fcf（0） |
| 68 | 43ed7c89（0）、9d0bcf64（0） |
| 69 | 311b1947（0）、85247c58（0）、ee6ad483（0） |
| 70 | 1a74085d（1）、1b1fe0e1（0）、2f1ae693（0）、37b5fb5e（0）、69f385da（1）、7ce70f01（0）、a64ccde3（0）、b7c46e5d（0）、da4abcbe（0） |
| 71a | — |
| 71b | 08f73fa2（1）、09b4a8e9（0）、3ddf9ffb（0）、5b225db7（0）、6a8230c1（0）、ac613e13（0）、d3880db6（0）、da5fa56f（1）、f81ae0a0（0） |
| 72 | 4b9efdf6（0）、8124b0d6（1）、83e0910a（0）、9621e65e（1）、aebe3f25（0）、cd04d15f（0）、d5b17467（0）、dc676138（0）、eda85c5d（0） |
| 73 | 233bd5ba（0）、5182486f（0）、677e21d3（0） |
| 74a | 443c483f（0）、bbff322c（0）、dccfdca3（0） |
| 74b | 05f0dee2（0）、aee3c41b（0）、cab5b704（0） |
| 75 | 0aa943bc（0）、42a4562b（1）、b45c8336（0） |
