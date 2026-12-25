# S12a 首轮冻结回归

本轮不能整体放行。实际失败和缺证分开记录，后续同版复验另列，保留本页。

- 冻结候选 `3875520529121f56858dfe02980702a4a6416a1a`，包含 `303f00319`。从干净的 s12a-t41 执行 `bash /private/tmp/s12a-env/suite.sh batch 3875520529121f56858dfe02980702a4a6416a1a all`。批次为 `/private/tmp/s12a-env/batch41.oTJJ0v`，清单 plan、摘要 tools.sha256、原始 results.tsv、逐例 create、stop 同存。脚本不随仓库提交。
- 每轮使用新建回环 MySQL 8.0.39 和 MinIO，分别 33241/synth、39241/synth-files。核实标签、完整 ID、无外部挂载、空库无桶与应用设置后迁移至 c941bd302e32。逐轮复核 init.log、两个 ID 及 stop 回显、current.openapi.json 与仓库字节。旧样本仅在该轮空环境由 ab4fd668d 或处理版 e6f42c0bf 的 API 和 Worker 制造。没有清理、填充或迁移真实数据。
- Chromium 41241、受控身份 API 51241，默认 default/admin。reader 只读、operator 按授权变化、other 异租户均为测试主体，具体见[身份装配](../../../backend/tests/support/file_media_access.py)。生成走实际 Worker 与本地受控提供方。只列明确计量的外发，未启提供方或无计数断言均为未知。未跑真实模型、MCP、真机或真实账号。
- 按表中入口链接查冻结版本对应测试。隔离目录相对于 `/private/tmp/s12a-env/`。首轮阶段日志见 suite/current.log、suite/manifest、api.log，旧样本另见 seed、legacy、reopen、original 或 verify。表中缩写 ID 取前八位，按本轮目录定位完整值。首轮与修正复验分列，未改旧日志。
- 本机 Bash 3.2 在 set -e 下独立执行失败的双括号条件仍继续。原调度未保存逐阶段 Node 退出码，出现 Node 异常但 manifest exit=0。下表的 PASS 仅为调度回显。判断以各阶段异常、实际 API、结束断言后的打印及对象差异为准，无明确末条按缺证。验收索引中的局部通过可由后续动作证明该断言已执行，不能推断整轮通过。
- 额外异常为模型配置首次并发读取触发唯一键冲突 1062，见布局及副本的 video-generation-options、资产定位和后页返回的 model-settings。接口返回 500，已交审查。首轮未改生产。

| 序 | 入口及调度记录 | 本轮判断 | 隔离目录 | 样本与观察 |
|---|---|---|---|---|
| 1 | [projectFileOwnership](../../../front/tests/projectFileOwnership.browser.mjs) · PASS | 失败 | t41.oVdRPG | 07a45f71ec704e2cbedcda3482be5238 下载相符，全局弹窗含甲和未使用 0 处，46 行同时匹配链接和选项，乙及设置未进入。改按精确链接 |
| 2 | [personalFiles](../../../front/tests/personalFiles.mysql.mjs) · PASS | 通过 | t41.PPM5LU | 7d2c5847 / d68a33ad64f442b0b163ba36abd14dbc 三条终点，重开字节、陌生主体拒绝及删卡后读取 |
| 3 | [fileLayouts](../../../front/tests/fileLayouts.mysql.mjs) · PASS | 通过 | t41.3Wc3gT | 64bda70c / d5e44ceaa222498b8f548f0fc9271050 两目录 80 条记录，末尾重新下载。另有视频配置 500，见异常 |
| 4 | [fileMedia](../../../front/tests/fileMedia.mysql.mjs) · PASS | 通过 | t41.V5g4yH | 9f00cd83 / c712f480fe8241d6b112d7b04b2d64b1 UTC 06:59:38.891 甲，42.130 甲乙，42.163 乙，42.902 无。末条跨租户隔离 |
| 5 | [fileSearch](../../../front/tests/fileSearch.browser.mjs) · PASS | 失败 | t41.56gMlj | filter-1798095609686 组合检索及后页预览已过。156 行重试后 48/69，等待 69 超时。补核对 48 后继续加载 |
| 6 | [fileUsage](../../../front/tests/fileUsage.mysql.mjs) · PASS | 缺证 | t41.D8C0Kd | 2cbbc74a 101 件分页，末次个人件 811ed4de9c1d47e99abd945323dcbf90 受理后下载 410。无 Node 退出记录 |
| 7 | [filePosition](../../../front/tests/filePosition.mysql.mjs) · PASS | 缺证 | t41.o43I63 | eefd1bc6 / 1b0242cd3ea7428ba229dd3204703370 末次清除失效画布后重读位置候选。无 Node 退出记录 |
| 8 | [filePaging](../../../front/tests/filePaging.mysql.mjs) · PASS | 缺证 | t41.ctxigS | 8e4cd751 / 1fc46714b634431f922735fdedf766ef 后页 49 件及迟到上传，末次清条件回甲首页。无 Node 退出记录 |
| 9 | [fileJoin](../../../front/tests/fileJoin.mysql.mjs) · PASS | 缺证 | t41.VHIntf | f20a0156 / ebff3b0e7534466ebad708bec3abfd71 UTC 07:03:20.961 降来源，21.872 降目标。末次演员图片列表已读，无 Node 退出记录 |
| 10 | [filePicker](../../../front/tests/filePicker.mysql.mjs) · PASS | 通过 | t41.WW8ysY | 277c7676 / 4f5cbfdbadf144fbafa325c89cfebc8b picker OK，专属 02ea5322 与副本 d600efdd 区分，四组各十视口完成 |
| 11 | [fileCopies](../../../front/tests/fileCopies.mysql.mjs) · PASS | 缺证 | t41.FH1XzH | 317fbdcf / 7da519a0→7c1d42a3、8759ce79 UTC 07:04:38.647 降目标，40.069 撤来源，共享对照 fa304d82 可读。末次转演员无退出证，另有视频配置 500 |
| 12 | [fileReplay](../../../front/tests/fileReplay.mysql.mjs) · PASS | 缺证 | t41.MExRyH | 094326c5 / 60ee9272ea5b4b5cb199853ceee77d46 旧确认重放、项目重建与原件下载 200，缺退出记录 |
| 13 | [fileRemoval](../../../front/tests/fileRemoval.mysql.mjs) · PASS | 缺证 | t41.IoQP1L | 5f14a4a3 / 0141f0dd6125437da74368c2da39eb2c 四组布局后转乙重读下载，末段无退出记录 |
| 14 | [fileGlobalRemoval](../../../front/tests/fileGlobalRemoval.mysql.mjs) · PASS | 缺证 | t41.8A6epx | 1798c7a8 / 4ac71478ba504228a05bc924b4d35ff9 四组布局后全局移除转乙重读下载，末段无退出记录 |
| 15 | [fileProjectDeletion](../../../front/tests/fileProjectDeletion.mysql.mjs) · PASS | 缺证 | t41.DCVZCD | 5f444e6c / 甲 2b41f6ba、共享 b3417580、个人 4457dfbb、副本 b6aa303e 仅开头打印，末段缺退出记录 |
| 16 | [fileDeletion](../../../front/tests/fileDeletion.mysql.mjs) · PASS | 缺证 | t41.vcBnud | 76e6b24f / 44b3291da9eb4b9e9930e3812d12612c 项目内 f638cbff 受理，桌面与窄屏四组后全局 98603917，末段无退出记录 |
| 17 | [fileAssetLocations](../../../front/tests/fileAssetLocations.mysql.mjs) · PASS | 缺证 | t41.DcdaNB | 9daa03cd / 702cc292dc3e44e0b33281efd8235837 甲可见七处，完整八处，四组双目录结束。末段旧定位缺退出记录，另有设置 500 |
| 18 | [fileFixedLocations](../../../front/tests/fileFixedLocations.mysql.mjs) · PASS | 缺证 | t41.mwmNmQ | e09a2c8a / 6761a4aae7e949f19c3afd69b4ad3137 未核实登记，解除甲后仍保留。无固定记录正例及退出记录 |
| 19 | [fileSourceIsolation](../../../front/tests/fileSourceIsolation.mysql.mjs) · PASS | 通过 | t41.ANF4Us | abb11eea 个人 c70eb30a、异租户 f20931b0、普通 e61c54de、专属 ee6eb96b、库 ae19d1bc。末条 source isolation passed |
| 20 | [fileHiddenUsage](../../../front/tests/fileHiddenUsage.mysql.mjs) · PASS | 通过 | t41.vrrCNp | 12623618 / e78a2c4c 隐藏 0→1→3，未知 1b2f0cb4 恢复及无使用对照 192cf3a9，末条下载核对 |
| 21 | [fileOwnershipRace](../../../front/tests/fileOwnershipRace.mysql.mjs) · PASS | 通过 | t41.8TEUKX | 3a661b7a / 82b960fa38fe4650b019b5d9d97165b5 五次重叠，最终甲丙丁，甲丙有位置，单对象，末条 Chromium OK |
| 22 | [fileGeneration](../../../front/tests/fileGeneration.helpers.mjs) · PASS | 通过 | t41.ItMzed | ca226a51 / 3a1f0d0d3e89516faf95fdf28f3de90a 生成一次两图，预览及重放仍一次，含后续独立生成及失败共三次，末条独立保存与失败核对 |
| 23 | [fileCanvas](../../../front/tests/fileCanvas.mysql.mjs) · PASS | 通过 | t41.c0D99n | 30726612 / 2ecb24c4、77be5ec6 另存再生成，任务 153b19c8，待交接 8a58f220，运行和交接均受保护，末条专属保护 |
| 24 | [fileRanges](../../../front/tests/fileRanges.mysql.mjs) · PASS | 通过 | t41.CTcyQk | 5b0c2c20 / 5ad543a3、9947fec9 真实大小、零字节、未知生成时间、十兆未使用及双目录四组结束 |
| 25 | [fileCanvasReturn](../../../front/tests/fileCanvasReturn.mysql.mjs) · PASS | 通过 | t41.N9nOWL | 683fcb34 / 8a5685e205fe58a6a21253050d48a41c 画布 56fdc7b0，撤权清参数，原选图仍在，四组各十视口结束 |
| 26 | [fileReturn](../../../front/tests/fileReturn.mysql.mjs) · PASS | 缺证 | t41.dinAZn | 652b1b94 / 2b32a98f、9a7527c2 任务 0f384b3e，末次失权后重读结果，末段实收与退出缺证，另有设置 500 |
| 27 | [fileCanvasDeletion](../../../front/tests/fileCanvasDeletion.mysql.mjs) · PASS | 通过 | t41.98DUQg | 30df2c3c / 3759f0b6、ae56ffdc、dea28f9a 删来源画布 b69daed8，另一个 f5690ffa 保留，末条 reopened |
| 28 | [fileChapterRemoval](../../../front/tests/fileChapterRemoval.mysql.mjs) · PASS | 通过 | t41.6UoWdi | acb3b62c / 4608f5d5、488091b3 忙碌保护，读者拒绝，保留在用及未知各一，重选、同名新章和同号新项目隔离，实收仍一次 |
| 29 | [fileProcessing](../../../front/tests/fileProcessing.mysql.mjs) · PASS | 通过 | t41.qfkGsa | 0a4d8364 / 64148471 先验待处理再开 Worker，手选帧 9ef7a3e9、尾帧 0439f547、音轨 765a4d9a，末条保留及重选 |
| 30 | [fileFreeCanvas](../../../front/tests/fileFreeCanvas.mysql.mjs) · PASS | 缺证 | t41.ijOWNi | 79eb9e2a / 47754b1c UTC 07:19:47.515 撤甲，49.670 再撤乙，旧任务 56b80595 缺输入实收 0，重选任务 c37e1dd0 成功实收 1，末次请求体断言无退出证 |
| 31 | [fileDeletionState](../../../front/tests/fileDeletionState.mysql.mjs) · PASS | 通过 | t41.E8pxqe | 89cbcd0d / 0bdf1236802141928b3fe086eacf00f2 先受理，后开 Worker。两份存储清单仅少目标 229 B，同名 95106a9c、封面 c387c3fd、异租户 d894cd21 保留，不推断空间 |
| 32 | [fileCanvasInterrupt](../../../front/tests/fileCanvas.mysql.mjs) · PASS | 通过 | t41.ridwdj | 8ca3a71a / 13f6166d、c8e33934 运行 8d385639，待交接 e6fefdc4，挂起后排队 39937452，恢复再中断仍保护，末条专属保护 |
| 33 | [fileDeletionRace](../../../front/tests/fileDeletionRace.mysql.mjs) · PASS | 通过 | t41.YfSwe0 | 8c7dd1e3 / 2e36997d 任务排队时实收 0，运行时 1，删除 409。先受理的 da76c1af、69a67a9b 由在桶到消失，其余六件仍在 |
| 34 | [fileLegacy](../../../front/tests/fileLegacy.mysql.mjs) · PASS | 通过 | t41.qo9RKi | 街景 094e2671，旧输出 50fba62a 和 38ef7bce。制样两次生成，当前两次检索与重选 38ef7bce，回旧服务核名未变 |
| 35 | [fileProcessingLegacy](../../../front/tests/fileProcessing.mysql.mjs) · PASS | 通过 | t41.5qEioK | 28c25c0f / 0a41bda0 旧源视频，音轨 077d27fb、尾帧 80108cd8、选帧 83563e68，当前保留并重选 |
| 36 | [fileTwoProjects](../../../front/tests/fileTwoProjects.mysql.mjs) · PASS | 通过 | t41.6cqmWK | 新 fb58fca3 由 3e3b4d2e 加到 42646a96，旧 4291b6d6 由 7f876f6a 加到 70494565。两次生成制样，双旅程管理实收空，乙分别保留使用及仅归属，旧请求 12947ea3 查证 |
