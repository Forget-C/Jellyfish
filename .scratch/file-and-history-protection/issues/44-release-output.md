# 44: 主动删除普通历史输出

**What to build:** 从画布成果或文件管理只删除已确认的闲置旧版，保留生成记录，重开停用原媒体操作。（S12b 用户故事 3、45、47、61、62、86、87）

**Blocked by:** 32, 36, 43

**Status:** ready-for-agent

**规格对照**　F-01、B-03

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 对照仅剩生成历史的旧输出与无历史闲置文件，先浏览和取消，再从画布成果或文件管理明确删除其中一件。多项目转全局。
- [x] 用实际 Worker 和隔离存储核实目标原件及附属对象完成，另一文件不变。双击和旧请求只查原决定。
- [x] 重开历史显示原件已删除，停用播放、下载、另存、选片和引用，保留已有生成条件、费用及原运行结论。不将读取故障当成删除。

## Comments

### F-01、B-03 本人确认与历史重开

- 审查基线 6dc1c95e2，实施起点 01db18336。核对 32 的 VpIDUg、NsDOEv 对象保护与清理失败，36 的 Rn8A4e 双击及丢回执，43 的 K8sEmlGb、eArORVGr 资格预览和保护。写测试前沿用配对画布实际制作、浏览器文件管理、公开 API、独占 MySQL、私有 MinIO 和真实 Worker。仅合成视频和本机受控提供方。
- hOmt0IHw 首败。旧版 09d42bf0 只有 generated 和 canvas_history 登记、任务仅历史输出，资格为 eligible，但浏览器找不到「删除文件」。修复后 4xLKydWv 可进入核对，取消按钮定位超时，按现有两字按钮字距修正。仅放行可核实的场次画布历史输出，仍有实际使用、旧输入、人工备注、报告、未核实的来源均不走本入口。沿用单件 DELETE 和项目共享锁、文件排他锁，在锁内重新核对本人、归属与变动回执、历史登记、任务和权限。只解除已核清的目录登记，完整执行底层引用与候选保护，冲突一起回滚。
- qkQvCUwt 单项目退出 0。首版 4c623302 双击只提交一次，删除 200、竞争选片 422，旧下载和另存 410。实际 Worker 仅清除 generated/1b23fb01c8f147b88fcc2ba5f39b915b/0，同字节闲置 be7ed8ba 和已选 936462cc 原件完整。Q0AjOqXr 多项目退出 0。取消后原件详情一致，加入 history-share 后单项目旧版本 409，项目页仅提供全局核对链接。撤权后提交完整清单 403。恢复权限、重新核对后仅删除 2e4efabc，保留 aff24d5a 和已选 2a025df6。存储仅少 generated/742531c31c384a2f8136e34a3c5dce5d/0，样本无独立缩略图，独立缩略图与共享对象另见 32。
- 复建沿 43 使用 Node 24、Chrome、FFmpeg、独立 TMPDIR，CANVAS_TEST_PYTHON 指向本树 backend/.venv/bin/python。每轮在 33244 起 MySQL 8.0.39 空库 jellyfish_check_s12b44_加秒级时间戳，CANVAS_BROWSER_DATABASE_URL 指向回环隔离库。CANVAS_BROWSER_PRIVATE_BUCKET=1，S3_ENDPOINT_URL=http://127.0.0.1:39344，S3_REGION_NAME=us-east-1，测试凭据 synthuser / synthpass，S3_BUCKET_NAME=jf44-加同一时间戳。先在 backend 执行 python init_storage.py，根目录执行 `node front/tests/planShot.browser.mjs --five-versions --history-check --delete-output`，前端 41244、API 51244。测试自动在受理后另启 python -m app.task_worker 运行文件维护。临时入口 bash /private/tmp/jf12-44-run。
- S01b 18 无智能任务采用、阻止或恢复变更，不读 Trace。S02g.2 未增加引用类别、迁移或通用任务字段。删除复用详情和 TaskQueries，历史版本复用最近归属回执。画布快照新增按原件 ID 批量核权查询，只有明确状态才标记删除。OpenAPI 与生成客户端增加 CanvasNodeRead.output_deletions，FileDetailRead 更新两个字段的说明。切表后同版重跑上述旅程及 31、37、43，核对任务输入输出、选片与删除先后、受理和终态重开，保留生成条件和已有计量，未知费用不补算。
- 9WFYwbuy 扩展双向竞争时同时重新生成客户端引发 Vite 热重载，「打开画布」等待超时，未进入竞争。先完成客户端同步，再合入 94a28e2d5，复验 Oy4fV7JI 退出 0。画布 36cff9fe 四版制作，第一版 c888442e 先选片 200、完整版本删除 409，已采用原件字节相同。恢复原选择后重新核对，浏览器双击只发一次删除 200、并发旧选片 422 INVALID_MEDIA_FILE，完整画布未改变。两次均由独立 MySQL 会话观察文件行从一个等待线程到两个后放锁。补 37 仅历史原件双方竞争。
- 补 31 的受理与重开。Worker 前刷新文件深链接显示正在删除，运行快照 pending，另存、下载 410。Worker 后重放返回 200，申请时间仍是 2026-12-29T08:56:20，桶只少 generated/3c581c08a5744cf3a5f461a0dd919fd6/0。闲置 f26ae826 与已选 9000381b 仍与原字节一致。原运行除可用性与删除标志外逐值一致，任务列表不变，历史显示原件已删除，无播放和另存，候选列表保留已选件并退出第一版。媒体请求、视频创建、验收和分析实收均未增加。未触及公网签发，沿用 31 限制。Vite CSS、动态导入、Node 弃用及关闭服务时的取消提示保留。
- 独立 33294 / 39394，jellyfish_check_s12b44py_时间戳、jf44py-时间戳，设置 JELLYFISH_TEST_MYSQL_URL 与 JELLYFISH_TEST_STORAGE=1，执行 init_storage.py、python -m tests.isolated_mysql migrate 及 python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_files_catalog_api.py tests/test_studio_files_service.py tests/test_generation_canvas_images.py tests/test_generation_canvas_lifecycle.py tests/services/test_task_files.py tests/services/test_file_cleanup.py，88 通过、2 项弃用警告。后续后端仅改字段说明。OpenAPI 从当前应用直接导出并运行 pnpm --dir front run openapi:gen，逐值核实差异。typecheck、旅程配置 3/3、Chrome workbench-ui 单项通过，定向 ESLint 0 错误 10 项日志警告。未执行整套跨领域 workbench 或全仓回归。
- kXLCfssU 后端 88 项通过，uv run --frozen --no-sync pylint app 10/10。同步 52 的 1ad48cee0 至 a66b08794，OpenAPI 冲突按合并后应用进程内导出，除本票两个 schema 之外逐值一致。typecheck 通过，yJoIvcek 复跑上述完整浏览器旅程退出 0。cab0fbb6 先选片 200、删除 409，恢复后先删 200、选片 422。双击单次，Worker 只减少 generated/8a6f62ebd9054d68a82c249241ad6485/0，保留闲置 80308ad2 与选片 4a2d4ed8。重开与管理零新增生成调用断言通过。

- 审查复验。86b0a3528 未核清历史来源保留，已核实旧输出与普通参考组合按版本确认。配对画布 RepsclQg、lm2OPICB、Ca4sSlB4 复验旧输出、上传输入、报告与备注，重放更新为 409。混合普通参考用例为后端夹具。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 98d6adeda 核对。CkOFV6cj 等锁时请求上下文失效。PsNIfImD 改为顺序复验，不作新并发证据。7df9282d 在历史仍可见且 pending 时旧领取 404、新导出 409、Range 及缩略图 410。Worker 仅减一键，重放 409，保留闲置与选片件、旧任务及运行结论，管理期生成增量 0。 见[复验与限制](../evidence/final.md)。
