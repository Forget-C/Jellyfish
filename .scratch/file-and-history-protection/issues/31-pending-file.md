# 31: 受理后停止新使用

**What to build:** 暂停后台处理，用旧页面尝试读取、另存、加项目、签发和取材，均不得建立新使用。（S12b 用户故事 69、71、72、79）

**Blocked by:** 08, 09

**Status:** ready-for-agent

**规格对照**　I-01、H-06

**验收边界**　通过文件管理和公开 API、隔离 MySQL、一次性私有对象存储及实际 Worker，按原申请、业务重开和存储对象前后差异分别核实。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 在后台消费暂停时受理一个合格原件，重开显示正在删除，可查状态及获准历史，未宣称释放空间。
- [x] 从旧页面和公开接口逐项尝试新增归属、下载、分段读取、缩略图、导出领取、新签发、选片、生成参考和复制，均不能使用该原件或将其外发。
- [x] 刷新后原件退出可用选择，独立副本仍可读。重复提交指向原申请，旧限时地址的实际存续另记。

## Comments

### I-01 暂停消费与旧页面

- 沿用 08 的读取隔离和 09 的普通单件受理。测试前按已确认边界核对。Chromium 双窗口核实旧草稿、获准重开与刷新，公开 API 核实重复申请和新使用，隔离 MySQL、私有 MinIO 与实际 Worker 核实对象差异。仅合成 PNG 和本地受控提供方。
- 复建见 [隔离主体](../../../backend/tests/support/file_media_access.py)。先停 Worker，同一独占两位端口尾号导出 S12A_API、S12A_FRONT、SYNTH_GRANTS，S12A_PYTHON 指向含 boto3 的解释器。根目录运行 `S12A_WAIT_WORKER=1 node front/tests/fileDeletionState.mysql.mjs`，出现 pending, verify storage 后在同环境 backend 启动 `python -m app.task_worker`。
- 首败 t31.EMvd6P，原件 4d120da0 受理后详情 pending，深链接重开等待「正在删除」超时。文件管理现复用删除进度组件，按当前权限重查，不再对已获准的删除记录尝试预览。t31.5rEVM7 重开通过，内容卡绑定实际返回 422 INVALID_MEDIA_FILE，修正原先 409/410 的测试假设。定向 ESLint 初验脚本有两处块内函数声明，改为局部函数表达式后仅 8 处日志警告，typecheck 通过。
- t31.LAAPJf 已验证 72ffc85f 的加入项目、设计参考、下载、Range 和缩略图 410，异租户和未授权成员详情 404，绑定拒绝且画布文档不变。旧脚本假定 order 排在第一位，实际 shared_only 在前，刷新等待超时。按查询参数名识别后重试。
- 缺证保留。合格的普通上传没有画布生成成果、选片来源或既发交付地址。无法以它建立真实的旧导出领取、选片、生成参考外发、新签发和旧地址存续证据。08 的撤权证据与此场景分列，后续仅历史成果具备受理资格后需补验。单件 DELETE 返回空数据，按同一文件重读相同状态核对幂等，不声称读到了独立申请号。本次仅改深链接展示和浏览器脚本，没有新增引用类型、后端查询、任务字段、迁移、公共模型或 OpenAPI 变更。
- t31.EbebKs 刷新通过，切换读者核权时超时，日志只有管理会话的进度请求。改为分别等待对应 GET 响应，核对 200 和 404 后再断言提示。t31.rtDhTg 在独占 33231、39231、51231、41231 退出 0。原件 8bd3b6b8 受理后深链接显示正在删除，未提示空间释放，重放前后详情相同，未使用列表退出。旧封面草稿不能建立复制，明确重选同名新件 4dc56277 才能保存。独立封面副本 f7440e4e 全程可读，受理前后对象集一致，实际 Worker 后只少该 PNG 原件，重开显示文件已删除，异租户 d8059ed0 仍可读。受控提供方实收 0。普通上传无额外制作历史，未据此签收跨域分支。

### I-01 补验选片、导出与限时地址

- 更正上次缺证。普通上传可先作为镜头外部选片取得导出凭据，撤下引用后再按普通申请受理。沿用 [S10b 66](../../delivered-canvas-production/issues/66-file-race.md) 的真实配对画布旅程，`node front/tests/planShot.browser.mjs --original-race`，独立 TMPDIR，MySQL 8.0.39 在 33231 使用 jellyfish_check_s12b31_加秒级时间戳，私有 MinIO 在 39331 使用 jf31-加同一时间戳，CANVAS_BROWSER_PRIVATE_BUCKET=1，Vite/API 在 26602/26603。
- s12b31.kRRmvxkt 通过。方案 346edd20，配对画布 16031b41，制样分析 1、生成 1，成果 b949a336。新上传 2322e1af 先选入、签出两份导出，第一份领取字节相同。恢复前一选择、受理删除后，第二份领取和新导出均 404。旧选片与起始图生成参考共同换入返回 422 INVALID_MEDIA_FILE。拒绝前后原件均为 pending，画布、前一原件、生成展开、方案、原成果和任务无误改，管理与竞争过程未增调用。撤下选片同时退出了导出范围，不能单独归因于删除标记。未删除受保护的生成成果。
- 新空库与新桶沿用上述端口，S3_ACCESS_KEY_ID=synthuser、S3_SECRET_ACCESS_KEY=synthpass，JELLYFISH_TEST_MYSQL_URL 指向本次隔离库，backend 执行 `python init_storage.py`、`python -m tests.isolated_mysql migrate`、`S12B_PENDING_REFERENCE=1 python -m tests.isolated_mysql pytest -q tests/test_pending_reference.py`。以正式 API 测试应用上传 5 秒合成视频并通过预检。s12b31.YMviiwgE 连同模型卡撤下只得 404，改为保留模型卡。s12b31.uWVs0t5c 旧预检 409、重绑 422，测试应用诊断字段为 detail，修正误读 data；同轮已有可灵恢复回归 6 通过。
- s12b31.OWNYcj7u 通过。受理后下载 410，旧预检 409，原文档重绑 422 INVALID_MEDIA_FILE，实际 Worker 运行一轮，运行列表为空，签发和外发均未触达。独立回环 MinIO 交付对照桶以 SDK 在删除前签发 60 秒地址，受理后有效期内仍读得同一合成视频。未用该地址调用供应商。存储配置的 OSS 签发与私有端点拒绝 10 通过，既有交付副本签发前撤权不再签发。产品要求公网 HTTPS，隔离范围禁止公网实测，未放宽端点校验，SDK 对照不等同于公网地址寿命。
- 复核第 2 项的旧入口阻断及第 3 项的同件状态重放与旧地址存续。现有删除为文件行加锁并核对 delete_requested_at，已受理直接返回，按文件标识追踪原决定。第 1 项普通件可读原详情和状态，但含生成历史的受理后重开仍留待 43、44，不能以普通上传代替。前端 typecheck 通过，originalRace 定向 ESLint 仅 4 项日志警告。无新增产品接口或任务结构改动。

- 533d55a6b 证据核对。44 Oy4fV7JI 补齐消费前深链接、运行 pending 及另存下载 410。受理归属以 t93.cp6aCc 为准。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 98d6adeda 核对。I-01 t31.N0hsKu 普通件受理后深链接显示正在删除，拒绝新引用、读取和下载，独立副本保留。XXUlf6o7 拒绝旧选片及生成参考。P4HDJx71 旧预检 409、重绑 422，未签发或外发。另桶提前签发的 60 秒 MinIO 地址期内可读，未推断公网存续。 见[复验与限制](../evidence/final.md)。
