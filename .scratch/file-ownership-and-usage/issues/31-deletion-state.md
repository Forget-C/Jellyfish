# 31: 删除受理与重选

**What to build:** 区分受理和实际删除，失效选图停止使用，保留输入供重选。（S12a 用户故事 53、70、71、73）

**Blocked by:** 09, 29

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 J。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。移除和删除只用可丢弃样本。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 仅在可丢弃且符合现行删除条件的普通文件上，分别核实受理、后台清理及实际完成。不能以列表消失推断已删除或空间已释放。
- [x] 受理后刷新，文件不再出现在可选清单，新的下载、参考、选用和绑定请求被拒绝。在仍获准查看的记录中区分正在删除与已删除。
- [ ] 当前浏览器已知未保存选图时先提示保存或放弃。另一端提交已失效选图时指出缺项，保留其余输入并允许重选。
- [x] 同名文件重新上传不替换失效的已选原件。失败或无权读取时不误报删除完成，不引入跨设备草稿占用。

## Comments

- 基线 981ec0aa9，含 303f00319、09、29、30。本票沿用 Testing Decisions 的 Chromium 与多客户端公开接口两条边界，隔离 MySQL、MinIO、实际 Worker，仅合成普通上传。临时目录 `/private/tmp/s12a-env/t31.Hzcslh`。
- 首败 551e71db 受理后详情缺少清理阶段，fcf8f3b6 同浏览器封面草稿未提示即删除，79de86e5 无进度核对入口。保留 deleted 不可用语义，详情增加 deletion_status，通知和可见记录按详情核实。Web Locks 提示仅覆盖支持该能力的同源标签页项目与画布封面草稿，无服务器占用。
- `S12A_WAIT_WORKER=1 node tests/fileDeletionState.mysql.mjs` 配合 stage.sh serve 和 worker。11d262a3 在 Chromium 同浏览器阻止未保存封面删除，独立上下文受理 ff62dc28，下载、加入、长期参考和旧封面提交 410，读者与异租户详情 404。同名新件 950d229f 未自动替换，手动重选保存后重开保留简介和封面。进度核对从正在删除到文件已删除。MinIO list/get 对照 before、after，原件 229 B 后消失，新件、封面副本 57106acd 与异租户 beb69211 保留。未推断空间释放。
- 本票 51231 契约生成并剔除无关空行。pnpm --dir front run typecheck 通过。后端 uv run --no-sync pytest -q tests/test_file*.py tests/test_studio_files_service.py 首轮 15 过 11 跳过，启用测试桶重跑 test_file_access_api.py 9 过 2 跳过（另需独立行锁测试库）。uv run --no-sync pylint app 仅既有 chapters/tasks.py:431 R0916，本票未改。未覆盖真实账号、全部选图入口、任务历史实样及全部布局，未调用真实模型。
- 最终复验 17685a10，刷新文件管理及搜索均不再出现 e5baef1d，切至无权读者核对进度时显示「无法读取文件详情」且未报已删除。恢复授权、启动真实 Worker 后核对显示已删除，before2 与 after2 仅少该原件，同名 ae4b0ef0 和相邻租户 3f09d88f 下载字节正确。受理提示改为静态回执，避免完成后仍提示正在清理。未保存选图按已验证的项目封面路径记录，其他草稿路径未全验，保留该项未勾。自动审批拒绝合入集成分支，交由合并者集成。
- 合入 21 基线 `576b15959` 后，隔离目录 `/private/tmp/s12a-env/t98.6NFdbr`，51298 契约 cmp 与仓库一致。Chromium 41298 执行 `S12A_WAIT_WORKER=1 node front/tests/fileDeletionState.mysql.mjs` 样本 9607b9da，通过未保存封面保护、无权核对及真实 Worker 启动后的删除进度核对。MinIO 启动 Worker 前后仅少 229 B 原件 45e7148a6c5f41f79721a3a0716e275c，同名与相邻租户样本仍可读。再运行 `node front/tests/filePaging.mysql.mjs` 样本 c8818f31 通过。前端 typecheck 通过，后端与 31 原提交一致，复用票内检查。
