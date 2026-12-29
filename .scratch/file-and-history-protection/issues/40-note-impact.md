# 40: 人工备注的删除影响

**What to build:** 识别只有人工备注的历史版本，展示保留文字及失去复看后果，默认排除且不能绕过。（S12b 用户故事 48、58、61）

**Blocked by:** 39

**Status:** ready-for-agent

**规格对照**　F-03

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 建立只有人工制作备注需要原件的样本，与普通生成记录和当前仍在用的原件对照。
- [x] 核对清单中默认排除仅备注项，说明失去复看能力和保留文字的范围，取消不改变文件或备注。
- [x] 普通确认或旧请求不能跳过额外选择，仍有正式用途时不得以备注确认代替解除。

## Comments

- 从 ff1c6afb5 核对 39 的 HxbFPVpN 双图，旧输出仅历史、同批另存内容卡仍在用；Vshk1lVa 和 lZuQfg3I 区分已取消和未核清。沿用同一条配对交付、正式制作和另存旅程，复建两次双图。用公开画布 PUT 对第一批的两件原件分别保存「保留晨光和门框」「保留侧光」，第二批保留普通历史对照。用 Chromium、公开文件及画布 API、实际 Worker、独立空 MySQL 8.0.39、私有 MinIO 桶及本地受控提供方。无业务 .env。
- 首败 1QOgwEwi，保存后文件详情没有 material_notes，普通历史对照得到 undefined。现沿用已核权画布位置查询，按原件精确匹配正式素材备注，过滤纯空白，不计作实际用途。文件详情按画布列出文字及失去复看的后果。普通删除和登记时保留保护。1moHD6nq 读到首条备注后，Playwright 报 Please use browser.newContext()，改用独立浏览器页。
- 复建采用 25 票同种隔离环境，Node 24 执行 `node front/tests/planShot.browser.mjs --produce-still --file-result-items`。本次临时独占 41240/51240，数据库 33240 的 jellyfish_check_s12b40_时间戳，存储 39340 的 jf40-时间戳，独立 TMPDIR。后端另起 33290/39390，在 backend 以 `.venv/bin/python -m tests.isolated_mysql migrate` 和同入口 `pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_files_catalog_api.py tests/test_studio_files_service.py` 核对，27 通过。直接导出本树 FastAPI OpenAPI 再运行 pnpm --dir front run openapi:gen，核对仅 FileDetailRead 新增 material_notes；typecheck 通过。
- S01b 无智能采用、阻止和恢复变化，不读 Trace。S02g.2 无新任务字段、任务查询、迁移或引用表。读取 GenerationCanvas.document 的 material_notes，删除登记时另查未展示的原件备注。任务切换后重放上述旅程，核对同批结果身份、实际用途、历史状态及旧删除请求。本票未开放历史释放，批量清单的主动纳入、本人确认、受理和释放后回看留待对应后续票复验。此处关闭详情只覆盖放弃核对。
- WLgxujWi 退出 0。画布 c0168f07、运行 f5d1456d 的 d52e03eb 仅历史并显示默认排除，e09333cb 仍由内容卡 f298538c 持有，未显示可额外纳入。两项均显示各自文字及失去复看提示，无普通删除按钮；Esc 退出，全局与项目 DELETE 各两次均 409，原件可下载，重读画布备注一致。67f4bdbd 普通历史无备注。受控制样双图两次，文件操作新增生成 0。
- 同步 37 项目共享锁后 AdfdPOFs 退出 0，画布 2c828a29 的 d3647d34 仅备注与 95fc9f6a 仍持有的对照均通过，普通历史 bf7edb71 无备注，文件操作生成仍为零；后端同四文件 27 通过。38 仅改批量旅程及相关测试，单镜路径未变，合入后 node --test front/tests/productionJourneys.test.mjs 3 通过。uv run pylint app 10/10，脚本语法及差异检查通过，定向 ESLint 仅原有控制台警告，保留 Vite 和 Node 提示。

- 审查复验。86b0a3528 在分页与跨页全选前核对逐件可见报告。范围外项目报告的 SQLite HTTP 夹具由仍命中 clip 修复到移除报告后才重新命中。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。AdfdPOFs 仅备注默认排除，53 UyyCoIar 取消后重读，46 A8iWPB3X 释放后保留文字。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。
