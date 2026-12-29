# 32: 原件与附属缩略图

**What to build:** 验证有无缩略图、相同对象、独立缩略图与共享存储，保护其他原件、衍生物和租户。（S12b 用户故事 20、73、97）

**Blocked by:** 31

**Status:** ready-for-agent

**规格对照**　I-02

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 分别准备无缩略图、独立缩略图、与原件同一对象的缩略图及共享存储对象，操作前记录目标和必须保留的对象。
- [x] 经真实后台处理，仅清理目标原件和应随其退出的专属附属对象，同一对象不重复清理，不破坏仍需共享对象的其他原件。
- [x] 用独立读取和存储前后对照证实完成，核实相邻租户、独立副本及衍生文件可用，不能凭列表消失报告成功。

## Comments

### I-02 原件和缩略图按对象核对

- 31 的普通上传受理、停止读取、公开状态和 Worker 完成已实测。生成历史重开的缺口不用于本票签收。写测试前沿用已确认边界。Chromium 核对管理入口确认和重开，公开 API 核对逐件状态、封面和独立字节，实际 Worker 与一次性私有 MinIO 核对存续及请求次数。仅在隔离 MySQL 补造上传接口不接受的缩略图关系，不改受理和终态。文件原件键有唯一约束，覆盖另一件的缩略图指向本件原件及反向关系。
- 复建沿用 [隔离环境](../../../backend/tests/support/file_media_access.py)，端口后缀 32，独立空库空桶，先暂停 Worker。S12A_PYTHON 指向装有 boto3 和 pymysql 的解释器，根目录执行 `node front/tests/fileSharedObjects.mysql.mjs`。出现 pending, verify storage 后在 backend 运行 `python -m app.task_worker`。本轮 MinIO 监听 38232，39232 用回环 HTTP 转发保留原 Host，仅记录 DELETE 状态与对象路径。逐行核对 removed 各一次，再核对 reader 和 held 各一次。
- 首败 t32.hGEdU2。5 件应删除 5 个对象，存储收到 7 次 204，多删仍为他人原件的 0a4ba16f、仍供他人预览的 e62bf289。修复后 t32.nxMKFQ 通过，11 个对象保留 6 个，5 次 204。增加并发双申请与最后引用退出后 t32.VpIDUg 通过，7 份申请由 pending 到 deleted，下载和缩略图均 410。13 个对象先减至 6 个。无预览 6543bb89、同键 ef879853、独立预览 82e1e87e 及 previews/92eb5985.png、借用其他原件为预览的 f478e838、并发进入等待的共享两件 1289760b 和 ec27fb35 共 7 次 204，每个对象一次。
- 同名同字节 395b3cf2、项目封面副本 ee0d241d、独立裁剪后上传的 230bca00、异租户 baa70718 均重读一致。2d4cad38 原件继续供 91d04cf8 预览，后者单独申请后再减至 4 个对象，两键各 1 次 204。受控提供方实收 0。衍生件是本地 FFmpeg 裁剪后独立入库，未替代制作链路历史核对。
- 每非空清理页新增一次租户内原件与缩略图引用查询，按原始键精确归集。内部 PendingFileDeletion 传递本轮负责清理的去重对象，未改数据库、任务字段、通用领取、公开模型或 OpenAPI。S02g.2 切换后重跑本旅程。单 Worker 同轮分配不代表故障后或多 Worker 仅生效一次，33、35 复验部分失败和重复领取，59 另核对可证字节及共享去重，不能按文件状态计量空间。
- 清理和文件服务回归 16 通过，前端 typecheck 通过，定向 ESLint 仅 1 处日志警告。环境 PATH 无 uv，使用同一后端虚拟环境的 `python -m pylint app` 得 10.00/10。
- 附加故障初验 t32.OR3V8o。临时 Worker 仅可读任务表和部分文件列，在调度阶段即报 OperationalError，未进入文件核查，不能作为核查失败的证据。
- t32.NSdOEv 复验通过。7 件已受理后，额外启动同库受限 Worker，仅授 files 的 id、tenant_id、deleted_at、delete_requested_at、storage_key 读权限，其他临时表授 SELECT 和 UPDATE。缺 thumbnail_key 读权限时进入文件维护，记录 file maintenance failed: OperationalError，停下该进程后核实存储 DELETE 为零。再启动正常 Worker，沿原申请完成，后续退出最后依赖的 2aae9e14 和 148fd42e 也仅各删除一次。全过程 9 个不同对象各一次 204，无额外生成。此故障覆盖无法读取待核对清单，未单独注入第二条 SQL 的执行故障。
