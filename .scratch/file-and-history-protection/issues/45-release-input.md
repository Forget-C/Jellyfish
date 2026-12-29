# 45: 释放旧输入与再次制作

**What to build:** 仅历史输入删除后重开旧条件，缺失参考须重选、预检并重新授权。（S12b 用户故事 40、46、47、88）

**Blocked by:** 44

**Status:** ready-for-agent

**规格对照**　F-02

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [x] 以仅有旧任务输入为唯一历史用途，与仍在活动任务中使用的另一份原件对照，只有前者可明确释放。
- [x] 释放后重开旧任务仍能读到获准生成条件及已有用量费用，按旧条件再次制作时定位缺失项，不能偷偷代换或发送残缺请求。
- [x] 重新选定有效参考、预检并另行授权后，受控端只收到本次有效输入。旧记录保持原样，文件管理动作不产生请求。

## Comments

### F-02 仅历史输入与再次制作

- 审查基线 6dc1c95e2，实施起点 0e0d53364。44 的 yJoIvcek 已验证选片先后、本人确认、Worker 仅清目标、重开与零新增请求。测试前核对沿用 25 的实际交付画布、浏览器和公开 API、隔离 MySQL、私有 MinIO、实际 Worker 与本机受控视频提供方。只用合成输入，文件管理无模型调用。
- 首败 TamTaGtV。红图撤卡后排队和运行均保护，任务 5a1c1d3a 结束后 usage_status 为 history、使用数 0，仍不能申请。复用详情核权和 44 的确认版本、锁内重读与保护，限已知普通上传、只有场次画布历史输入、全部任务和已核实运行登记一致的原件。混合用途、来源或结果未核清均保留。M0rW5FbS 实际清理 5f9782df 后重开未提示重选，历史输入改为展开时按原件读取详情，分别显示删除中、已删除和未核清，保留当时的用途位置。
- U8hrrUvq 退出 0。开门任务 ca1ac188 使用的红图 8da1e639 仅剩历史。另起关门并撤卡，蓝图 0676d306 实际使用数 1、无画布占用、删除 409。本人在全局文件详情确认红图，删除 200、Worker 仅清 files/8da1e6399c424ca28be4d3699e870879.png，下载 410，蓝图仍与原字节相同。重开运行记录显示开门、已删除和重新选择提示。按旧文档写回 422 INVALID_MEDIA_FILE、旧预检另发 409，受控端实收、验收和分析未增加。通过公开接口明确换入蓝图、重新预检、独立授权新任务 a8daceef，实收仅新增一次开门、唯一图片逐字节等于蓝图。重读旧任务结果和运行记录在释放后与再次制作后均逐值一致，包括已记录的条件和计量。未对未知费用补算，未制备有真实账单的样本。重选和授权走公开 API，历史保持只读。
- 复建沿 44 的 Node 24、Chrome、FFmpeg、独立 TMPDIR 和 CANVAS_TEST_PYTHON。每轮用 MySQL 8.0.39 空库 jellyfish_check_s12b45_加秒级时间戳（33245），CANVAS_BROWSER_DATABASE_URL 指向回环隔离库。CANVAS_BROWSER_PRIVATE_BUCKET=1，S3_ENDPOINT_URL=http://127.0.0.1:39345，S3_REGION_NAME=us-east-1，测试凭据 synthuser / synthpass，私有桶 jf45-同一时间戳，backend 执行 python init_storage.py，再从根执行 node front/tests/batchProduction.browser.mjs --delete-input（41245、51245），受理后另启 python -m app.task_worker。临时入口 bash /private/tmp/jf12-45-run。
- kh3gcJfd 以 33295、39395、jellyfish_check_s12b45py_时间戳、jf45py-时间戳重建 44 的八文件后端定向回归（bash /private/tmp/jf12-45-py），88 通过，2 条弃用警告。uv run --frozen --no-sync pylint app 10/10，pnpm --dir front run typecheck、旅程配置 3/3、Chrome workbenchUi.browser.mjs 单项桌面和窄屏通过。定向 ESLint 无错误、20 条测试日志警告。保留 Vite CSS 和动态导入、Node 弃用提示。未运行跨领域 workbench 和全仓回归。
- S01b 18 无智能任务采用、阻止或恢复变化，业务不读 Trace。S02g.2 无新增引用类别、任务字段、公共模型结构或迁移。复用 TaskQueries 与既有输入核实，新增按已核实运行节点 ID 集合查询 CanvasRunNode.task_id，历史展开按媒体项读取原件详情。应用内 app.openapi() 导出后执行 pnpm --dir front run openapi:gen，逐值对照只有 FileDetailRead.can_request_deletion 说明变化。切表后重跑本旅程、25～30、38、44，核对任务输入与节点映射、活动和未核清保护、旧预检失效、清理重放及旧记录保留。
- 27 归档复验 CSFanbYd 首次沿用后端测试端口 33295，被浏览器夹具拒绝。换回 33245、39345 并新建隔离数据，运行 node front/tests/batchProduction.browser.mjs --archive-file（41227、51227）。kKM7rZwi 退出 0，任务 6a10a710 在下载与保存、发布待恢复时输入输出均保留，完成后仅历史输入与输出可核对，当前成果 99ce446d 保留。

- 审查复验。86b0a3528 未核清历史来源保留，已核实旧输出与普通参考组合按版本确认。配对画布 RepsclQg、lm2OPICB、Ca4sSlB4 复验旧输出、上传输入、报告与备注，重放更新为 409。混合普通参考用例为后端夹具。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 98d6adeda 核对。F-02 wUEGGSoF 任务 bbd21cc9 的 usage 为空，媒体回执无金额字段。Worker 仅清 450bdad6，活动蓝图保留。重开提示重选，旧写入 422、旧预检 409，新授权 65060d25 只发送蓝图。清理及重做后旧任务、运行逐值不变，管理新增生成 0。未获金额保持未知，不推算费用。 见[复验与限制](../evidence/final.md)。

- 98d6adeda 追加。NjXwocJ2 同件登记不变，从仅排队转为仅历史，重新核权后本人受理并仅清该件。 见[补验记录](../evidence/final.md)。
