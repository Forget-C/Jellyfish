# 44: 主动删除普通历史输出

**What to build:** 从画布成果或文件管理只删除已确认的闲置旧版，保留生成记录，重开停用原媒体操作。（S12b 用户故事 3、45、47、61、62、86、87）

**Blocked by:** 32, 36, 43

**Status:** ready-for-agent

**规格对照**　F-01、B-03

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [ ] 对照仅剩生成历史的旧输出与无历史闲置文件，先浏览和取消，再从画布成果或文件管理明确删除其中一件。多项目转全局。
- [ ] 用实际 Worker 和隔离存储核实目标原件及附属对象完成，另一文件不变。双击和旧请求只查原决定。
- [ ] 重开历史显示原件已删除，停用播放、下载、另存、选片和引用，保留已有生成条件、费用及原运行结论。不将读取故障当成删除。

## Comments

### F-01、B-03 本人确认与历史重开

- 审查基线 6dc1c95e2，实施起点 01db18336。核对 32 的 VpIDUg、NsDOEv 对象保护与清理失败，36 的 Rn8A4e 双击及丢回执，43 的 K8sEmlGb、eArORVGr 资格预览和保护。写测试前沿用配对画布实际制作、浏览器文件管理、公开 API、独占 MySQL、私有 MinIO 和真实 Worker。仅合成视频和本机受控提供方。
- hOmt0IHw 首败。旧版 09d42bf0 只有 generated 和 canvas_history 登记、任务仅历史输出，资格为 eligible，但浏览器找不到「删除文件」。修复后 4xLKydWv 可进入核对，取消按钮定位超时，按现有两字按钮字距修正。仅放行可核实的场次画布历史输出，仍有实际使用、旧输入、人工备注、报告、未核实的来源均不走本入口。沿用单件 DELETE 和项目共享锁、文件排他锁，在锁内重新核对本人、归属与变动回执、历史登记、任务和权限。只解除已核清的目录登记，完整执行底层引用与候选保护，冲突一起回滚。
- qkQvCUwt 单项目退出 0。首版 4c623302 双击只提交一次，删除 200、竞争选片 422，旧下载和另存 410。实际 Worker 仅清除 generated/1b23fb01c8f147b88fcc2ba5f39b915b/0，同字节闲置 be7ed8ba 和已选 936462cc 原件完整。Q0AjOqXr 多项目退出 0。取消后原件详情一致，加入 history-share 后单项目旧版本 409，项目页仅提供全局核对链接。撤权后提交完整清单 403。恢复权限、重新核对后仅删除 2e4efabc，保留 aff24d5a 和已选 2a025df6。存储仅少 generated/742531c31c384a2f8136e34a3c5dce5d/0，样本无独立缩略图，独立缩略图与共享对象另见 32。
- 复建沿 43 使用 Node 24、Chrome、FFmpeg、独立 TMPDIR，CANVAS_TEST_PYTHON 指向本树 backend/.venv/bin/python。每轮在 33244 起 MySQL 8.0.39 空库 jellyfish_check_s12b44_加秒级时间戳，CANVAS_BROWSER_DATABASE_URL 指向回环隔离库。CANVAS_BROWSER_PRIVATE_BUCKET=1，S3_ENDPOINT_URL=http://127.0.0.1:39344，S3_REGION_NAME=us-east-1，测试凭据 synthuser / synthpass，S3_BUCKET_NAME=jf44-加同一时间戳。先在 backend 执行 python init_storage.py，根目录执行 `node front/tests/planShot.browser.mjs --five-versions --history-check --delete-output`，前端 41244、API 51244。测试自动在受理后另启 python -m app.task_worker 运行文件维护。临时入口 bash /private/tmp/jf12-44-run。
- S01b 18 无智能任务采用、阻止或恢复变更，不读 Trace。S02g.2 未增加引用类别、迁移或通用任务字段。删除复用详情和 TaskQueries，历史版本复用最近归属回执。画布快照新增按原件 ID 批量核权查询，只有明确状态才标记删除。OpenAPI 与生成客户端增加 CanvasNodeRead.output_deletions，FileDetailRead 更新两个字段的说明。切表后同版重跑上述旅程及 31、37、43，核对任务输入输出、选片与删除先后、受理和终态重开，保留生成条件和已有计量，未知费用不补算。
