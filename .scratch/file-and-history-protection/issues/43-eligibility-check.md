# 43: 历史原件的单件资格预览

**What to build:** 逐件展示保留、额外确认或可删除，重核资产、任务、竞争写入与报告，未知继续保护。（S12b 用户故事 9、24、40、57、59、95）

**Blocked by:** 12, 27, 37, 38, 42

**Status:** ready-for-agent

**规格对照**　A-05、C-06、E-03、F-04、H-03

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 从真实历史项发起单件核对，分别构造仍有资产或制作使用、归档未完成、仅历史、带备注或报告及未知使用的样本，按件解释不同结果。
- [x] 受理前的实际使用优先于历史决定。检查新建使用及任务、保护尚未解除和已合法解除的对照，核不清的固定关系继续保留。
- [x] 清单说明原件、归属、可访问位置、不可恢复后果和记录保留。返回或取消不改变业务，预览本身不发起删除。

## Comments

- 审查基线 6dc1c95e2，从 380f6a29c 开工。按已确认边界复用 S09b 配对交付、S10b 五版视频及批量制作，Chromium、公开 API、实际 Worker、隔离 MySQL 和私有 MinIO。每轮只用一次性合成材料与本机受控端，不加载业务 .env。
- 前置核对。12 的 6a05049d 未知来源拒绝，封面切换及资产位置按原件重读。13 的 Take 6f0fa094、剪辑草稿损坏及恢复为退役契约证据。25 的 516e9d73 仅排队，26 的 5fa26986 未知及查回，27 的 l9Sf7y88 保存和发布中断、FbbtZAdM 部分归档，28 的 10119c77 取消未确认与另两路停止、已确认终止分开核对。29 的迟到轮询仅覆盖实际可达路径，30 的重复接管以清点六件实物为证。无主动回调证据，未将无活动计数当成释放证明。
- 37 的 2mLIfa6i、PIhkU7s7 证明选片、换图和删除两顺序；38 的 8q7xTL、pe1n42ji 证明隐藏使用、归属竞争及预检失效，旧请求也受输入变化影响。39 的 HxbFPVpN 仅历史对照，40 的 AdfdPOFs 单备注，41 的 Pi7V1kcT 内容卡、仅验收任务、仅报告，42 的 A4DfVGvU 同件两报告、备注变化及撤权。以上保留原分母，不把普通文件竞争抵作历史释放竞争。
- 8sMaDcsQ 首败。普通历史详情 usage_status 已是 history，资格字段缺失。FileDetailRead 新增 history_eligibility，file_usage_detail 复用完整使用核实及所有项目删除权限，默认 retain，已核清的普通历史为 eligible，备注或报告为 extra_confirmation。44 受理前须在锁内重新读取同一详情，另验输出范围、本人确认与版本。仅预览，不改 DELETE。与 51 分工，列表不计算资格。
- K8sEmlGb 退出 0。画布 5418f7a9 的 fe7593f2 普通历史预览显示不可恢复、保留任务记录，Esc 退出重读详情一致。另存到内容卡时保留，撤卡后仅报告 01faab1c、bb4a6d1a 需要额外确认；加备注后清空选择，撤权后未知且保留。04e2c6c9 仍为正式选片，即使有两报告也保留。两份报告材料普通 DELETE 均 409。四次制样验收，文件核对新增生成零。
- 复建沿 42 的独立 Node 24 环境，设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_BROWSER_PRIVATE_BUCKET=1、TMPDIR 及 S3 配置，每轮重建 MySQL 8.0.39 空库 jellyfish_check_s12b43_时间戳（33243）、MinIO 私有桶 jf43-时间戳（39343），先运行 backend/init_storage.py。依次运行 `node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --eligibility`（41243/51243）及 `node front/tests/batchProduction.browser.mjs --archive-file`（41227/51227）。vr9eDkjR 首次尝试另配 33343 被隔离夹具拒绝，按票号恢复专用端口。
- eArORVGr 退出 0。任务 040b8938 仅排队输入保留，下载、保存中红图及发布前结果 7f6c96b2 保留。重试后转入历史，输入和输出均 eligible。正式成果 0754bb33 仍保留。制样视频 3 次、查询 4 次、下载 3 次，文件管理新增生成零。未开放历史受理或释放，使用优先的真实竞争沿用 37、38，不能据此推定旧确认可重放。
- 另建 z2vJIvPE（33293/39393）运行 tests.isolated_mysql migrate 及 pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_files_catalog_api.py tests/test_studio_files_service.py，27 通过。前端 typecheck、旅程配置 3/3、语法和差异检查通过，定向 ESLint 仅 15 条日志警告。保留 Vite 和 Node 提示。uv run pylint app 改独立缓存后评分 10/10、退出 8，既有 file_listing.py:157 R0916 属 857c2a042，已告知 51。
- S01b 18 无智能采用、阻止或恢复变化，不读 Trace。S02g.2 无新引用、查询类型、任务字段或迁移。直接从本树 FastAPI 导出 OpenAPI 并运行 pnpm --dir front run openapi:gen，比对仅 FileDetailRead 新字段。任务表切换后同版重跑上述两旅程，核实任务输入输出、保存与发布、选片、报告、撤权及只读预览。
- 同步 2dc396e21 和 522b02093。51 已重构上述 file_listing.py 条件且记录 Pylint 通过。OpenAPI 单行冲突从合并后应用重新导出，移除本票新增字段后与 522b02093 逐值一致。两次同步后 typecheck 和旅程配置 3/3 均通过；未重复执行相同详情判定的浏览器和全量后端测试。

- 审查复验。86b0a3528 未核清历史来源保留，已核实旧输出与普通参考组合按版本确认。配对画布 RepsclQg、lm2OPICB、Ca4sSlB4 复验旧输出、上传输入、报告与备注，重放更新为 409。混合普通参考用例为后端夹具。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。
