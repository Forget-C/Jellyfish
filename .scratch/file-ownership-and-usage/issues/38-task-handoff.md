# 38: 在途任务与业务删除

**What to build:** 核实任务交接、来源消失与迟到回执，不重建已删内容或误删依赖。（S12a 用户故事 30、31、37、62、63、64）

**Blocked by:** 07, 13, 26, 27, 28

**Status:** ready-for-agent

**验收边界**　对照规格交错第 6 组。沿用公开 API、隔离后端、隔离 MySQL 与隔离对象存储，仅用可丢弃样本。涉及执行时用实际 Worker 和本地受控提供方。

- [x] 用实际 Worker 和受控提供方制造可观察的排队、执行、处理中及结果交接，记录依赖原件、任务回执和实际进展。
- [x] 在依赖尚未解除或结果未知时尝试移除或删除相关业务对象，无法安全处理则保留内容，不提前释放原件。
- [x] 以任务结束后只留历史、业务继续选用、独立提取完成和动态处理仍需来源为对照，重新查询用途及授权读取。
- [ ] 核对删卡、删画布、删章和删项目的获准范围。迟到结果或回执不能重建已删除内容、重挂旧归属或破坏其他使用者。缺失时序单列。

## Comments

- 基线 `59e147ebd`，祖先 `303f00319`。隔离目录 `/private/tmp/s12a-env/t38.Wr4cVL`，MySQL 8.0.39 `657106613fde`、MinIO `8654f4531368`，空库无桶检查后正式迁移。41238 Chromium 和 51238 公开接口使用 file_media_access.py 受控身份。下列入口均在 front.mTi9j9 快照用 S12A_FRONT、S12A_API、SYNTH_GRANTS 运行。新增行为首验均通过，无生产修正。
- 41 复验先在 Worker 停止时运行 `S12A_PENDING=1 node tests/fileProcessing.mysql.mjs`，pending verified 后启动同环境 `python -m app.task_worker`。e0aa3e4b 视频 f2122248 处理时音轨、视频卡、动态末帧三处，删除 409，完成后仅后两处。手选 a60e3a21、音轨 4c896bc2 和末帧 c66c9e04 删除来源后独立保留，读者下载一致、撤权及异租户 404，重选通过，见 proc.log。
- `node tests/fileCanvas.mysql.mjs` 首验 6d415bdf 执行中保护。扩展后 `S12A_INTERRUPT_WORKER=1 node tests/fileCanvas.mysql.mjs`，仅暂停本票 Worker（pause worker），queued 后恢复，interrupt worker 后正常中断。af2a9788 输入 a0e498c0，任务 def7cd6d 真实发出一份同字节参考图。阻塞提供方请求和第二张下载，先见 running 再见 saving，首张 c8510baf 为 pending，移除及删除均 409。排队 b03a4416、执行、交接三个阶段第二客户端分别删消费卡、画布 de3e1bc1、章、项目及移除输入均 409，文档和三处使用不变。放行后前一任务仅历史，内容和采用仍在。后一任务中断 failed，依赖 unknown，删除 409，原图可下载。另一项目读者不能查输入任务。见 c1.log、c2.log 和 api.log。
- `node tests/fileCanvasDeletion.mysql.mjs` 初验 24bd54fb，合并重复断言后 ec1f2f0b。删卡后原请求重放返回原 run_id，卡未重建，e17ff35f 仅历史，de2462f5 仍由另一画布使用。删画布后和重开后原请求均 404，历史用途未知，原件删除 409，仅一次生成。见 delete2.log。
- `node tests/fileChapterRemoval.mysql.mjs` 项目 d717f204，任务 ffa4ef82。生成中删章 409，完成后读者 403，管理员删章成功。696a8020 在另一章保留并再次选用。重建同号章及随后删除重建同号项目后，旧请求、任务结果和画布均 404，新项目无旧归属，两原件管理员下载不变，同号项目读者下载 404，提供方仅一次请求。见 chapter.log。
- 缺证单列。活动任务阻断删除，未制造删除成功后远端结果进入 Worker 的时序。旧提交回执重放仅覆盖公开入口，不能证明远端回调。受控身份不抵算真实账号，未覆盖 S12b 完整释放。仅改浏览器测试与本票，无后端、契约或布局变更。
- 前端快照 `pnpm run typecheck` 通过，首次 Node 18 有引擎警告，最终 Node 22 通过。已停止本票 Worker、服务和两容器。集成 c0233be1d 仅增加 35 的票和其他独立脚本，本票路径未变。
