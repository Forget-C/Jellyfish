# 41: 从送验内容卡到仅报告

**What to build:** 在途验收和仍在的内容卡保持保护，解除后列出受影响报告及无权核对的限制。（S12b 用户故事 49、50、70、95）

**Blocked by:** 39

**Status:** ready-for-agent

**规格对照**　F-04

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [x] 将指定历史版本另存内容卡并送验，分别核对在途任务和内容卡真实用途，任一仍在即禁止删除。
- [x] 通过合法操作只保留报告，确认列明对应材料、复看影响和保留结论，默认不纳入，应能返回获准报告。
- [x] 无权核对相关影响时不泄露报告信息也不允许代为放弃，不能以普通历史样本抵算仅报告情形。

## Comments

- 前置 39 的 HxbFPVpN 核对配对交付的指定旧版与同批内容卡，Vshk1lVa、lZuQfg3I 区分取消与未核清。沿用 40 的双图另存旅程，送验分支不保存素材备注。36 沿用详情 GET，无契约冲突。验收限真实 Chromium、公开 API、实际 Worker、一次性空 MySQL 8.0.39、私有 MinIO 桶及本地受控提供方。未加载业务 .env。
- enBwIAtk 启动时新场景未登记，补独立端口。kfj23fdq 首败，原件 dac27f03 另存、换输出、撤生成卡、送验，完成后仅卡一处，撤卡后仅历史，文件详情缺 report_impacts。QV5lYMwU 后端列出对应报告，浏览器未见默认排除提示。现按原件匹配报告中的内容、产物、多材料和联合材料，经项目、画布与固定章节核权后返回位置。受限时不暴露报告，无法核清的文件保留。登记删除独立检查，详情从现有报告或归档接口重新核权，按报告 ID 展开原始结论。
- eE8ZRXga 通过。画布 11e8d23c 的另存卡 d4d4d942 使用 ae5d97a8，验收任务 f487e724 排队时共两处，完成后仅卡一处，撤卡后实际使用零，报告 497909d1 仍有 risk 结论。浏览器显示送验材料、失去复看和保留文字及结论、默认排除，展开报告可读「核对材料」。切到被拒项目的文件管理员，文件详情仍可读但报告为空、无报告 ID、使用未核清，报告接口 403。普通删除各次 409，恢复原权限报告未改，原件可下载。双图制作两次、受控验收一次，文件核对新增生成零。
- 复建沿用 40 隔离方式，Node 24 运行 `node front/tests/planShot.browser.mjs --produce-still --file-result-items --file-report`，前后端 41241/51241、数据库 33241 的 jellyfish_check_s12b41_时间戳、私有桶 jf41-时间戳（39341），每次独立 TMPDIR。后端另起 33291/39391，在 backend 运行 `.venv/bin/python -m tests.isolated_mysql migrate` 和同入口 `pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_files_catalog_api.py tests/test_studio_files_service.py`，casC53El 27 通过。uv run pylint app 10/10、typecheck 通过，productionJourneys.test.mjs 3 通过。定向 ESLint 仅控制台警告，保留 Vite 和 Node 提示。
- S01b 不改智能采用、阻止和恢复，不读 Trace。S02g.2 无新增任务字段或任务查询、引用表、迁移。增加 CanvasCheckReport 材料匹配、FileDetailRead.report_impacts 与 FileReportImpact，直接导出本树 FastAPI OpenAPI 再运行 pnpm --dir front run openapi:gen，核对仅此两项 schema 改动。任务切换后同版复跑上述旅程，核验验收输入状态与原报告结论。未开放历史释放，批量清单、主动纳入、本人确认、释放后重读留待对应后续票；未用普通历史替代报告，未单验归档、多材料与联合报告。
- 合入 29 后 Pi7V1kcT 退出 0。最终旅程先核对卡 354ab20e 单独持有，再在验收期间撤卡，原件 627ac9cf 画布位置为空，任务 4efd3b8c 为唯一 running 输入，生成任务 bc307922 仅历史。两种独占状态分别删除均 409。验收完成后仅报告 6c66ed88，详情默认排除，按权展开可见原判断；无项目权限仍 403，文件核对生成零。勾选只覆盖本票详情及保护，不代表放行历史原件。

- 审查复验。86b0a3528 在分页与跨页全选前核对逐件可见报告。范围外项目报告的 SQLite HTTP 夹具由仍命中 clip 修复到移除报告后才重新命中。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。
