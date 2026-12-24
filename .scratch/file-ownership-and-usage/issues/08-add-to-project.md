# 08: 文件管理加入项目

**What to build:** 核对来源与目标后共用原件，不复制项目资料，取消不写入，重试不重复建立归属。（S12a 用户故事 17、19、20、21、22、23、24、76）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 B、F。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 在文件管理中选择允许共享的原件，确认前辨明文件、目标项目及共用原件的影响。预览、换目标和取消不产生归属。
- [x] 同时核实来源可共享与目标可操作。只可下载、无目标写权或来源失效时拒绝加入，目标项目不留下半份关联。
- [ ] 确认后从两项目重读同一原件，目标可按普通素材选用。未复制角色、参考组合、章节、画布、分镜或生成历史。
- [x] 再次加入同一项目时明确已有归属，不重复登记、不复制原件，不触发生成或分析。

## Comments

- 基线 `b970b247c`，已核对 `303f00319` 祖先及 01 的普通上传归属。隔离目录 `/private/tmp/s12a08`，MySQL 8.0.39 与 MinIO 分别为 `d9eff73897c6`、`ff271991f189`，仅回环 33208、39208。空库、无桶和应用配置核验后正式迁移、建桶。票树 browser_app 51208、Vite 快照 41208，按 `backend/tests/support/file_media_access.py` 设置受控主体。
- 公开入口首败。只读来源 `50023998`、演员专属图 `a92bb4db`、未知用途 `character_look` 样本 `481bd97f` 在旧 PATCH 都错误返回 200。逐项补充来源操作资格、完整业务引用保护和用途白名单后均拒绝。并发加入 `bab304a3`、可操作目标 `e33eca2a` 首次均 404，补 PUT 和 GET。目标项目与原件加锁，核对实际存储，新增普通 upload 归属，保留已有归属。已保存的 generated 与 generation_upload 仅接受空来源，含未知用途、画布引用或专属关系时保守拒绝。
- Chromium `3bb747eb` 首次等待目标项目超时，补文件预览中的目标选择、影响、确认与反馈。样本 `67f50111` 目标选图检查误取演员的空占位图，公开列表另有匹配原件的图片，改为按原件 ID 核对。首次 typecheck 指出 Object.hasOwn 超出项目目标版本，改用兼容调用。
- 接口契约由 51208 的 openapi.json 与 `pnpm --dir front run openapi:gen` 生成，去除生成器额外尾空行。后端 `uv run --no-sync pytest -q tests/test_file_access_api.py tests/test_files_catalog_api.py tests/test_file_deletion_api.py tests/test_files_storage_api.py tests/test_canvas_file_export.py` 开启隔离存储后 20 通过、2 个 MySQL 交错跳过。另建独立空库 jellyfish_check_08，运行 `python -m tests.isolated_mysql migrate` 和 `python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py` 全部 11 通过，含上述两个交错。首次 uv run --frozen 自动重装共享环境的 editable 项目，已通知协调者并改用 --no-sync。 `uv run --no-sync pylint app` 未通过，既有 projects.py:244 E1101、chapters/tasks.py:431 R0916，本票未改。
- `pnpm --dir front run typecheck` 复验通过。`node front/tests/fileJoin.mysql.mjs` 最终样本 `710af014`，原件 `a7799ca1d33a4bf0a89ca40ebb583736`。受控成员来源只读、目标只读各返回 403，异租户 404。管理员与成员同时加入乙分别得到一新一旧，重试已有，详情仅甲乙各一条、零使用。文件预览切换乙丙并 Esc 后仍仅甲乙。提交前撤去两项来源资格返回 404，未加入丙，恢复资格后原选择重试成功。刷新沿归属链接进入丙，三项目列表各一份、同编号、下载字节一致。丙演员列表为空，主动新建演员并选用后图片列表含原件。公开请求日志未见生成或分析提交。
- 40 组仅核对本票加入说明、确认按钮可达性、弹窗宽度及 Esc 返回，含模拟触控。未覆盖全部目录矩阵、真机或真实多账号。未构造全套角色、参考组合、章节、画布、分镜和生成历史以逐项核实未复制，第三项保留。未运行 Worker 或模型，不抵算实际外发和跨模块联验。S05a 只测未知用途字符串，未验证真实定妆照。选择器、自由画布与独立复制留待 09 和后续联验。
