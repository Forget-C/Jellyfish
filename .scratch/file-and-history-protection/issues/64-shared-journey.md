# 64: 跨章节与项目逐处解除

**What to build:** 从定妆照、跨章选片、画布参考、乙内容卡及自由画布逐处撤用，对照三种退出操作。（S12b 用户故事 14、18、23、32、93、94）

**Blocked by:** 10, 19, 44

**Status:** ready-for-agent

**规格对照**　J-01

**验收边界**　由真实浏览器走公开 API、隔离 MySQL、私有对象存储及实际 Worker。用 S05b、S09b 及 S10b 可复建的同版业务成果，缺失路径单列待验。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 在同版先证实是同一原件，逐处建立跨章选片、画布参考、人物定妆照、乙的内容卡及自由画布使用，另以真正独立的副本对照。
- [x] 逐处撤用、退出配对对象及移除项目归属，每步核对可见位置、保留权益、原件读取和永久删除资格，任何一处仍需即保护。
- [x] 最后一处解除后按剩余归属进入合法入口，主动确认并证明可释放。对照从项目移除、删除业务对象、永久删除三种实际结果，副本仍可用。

## Comments

### J-01 同一上传件逐处撤用

- 审查基线 `6dc1c95e2`，实施起点 `6a742500a`。10 的 t10.VYaecQ 已证实项目删除后乙和资产库副本继续读取，19 的 YaOntVHv 已证实配对删除仅退出原方案和原画布，44 的 yJoIvcek 已证实确认、重放和 Worker 按对象清理。写测试前沿用 Chromium、公开 API、独占 MySQL、私有 MinIO、实际 Worker 及本机受控端。只用合成图片，核查位置、归属、原件字节、永久删除资格及释放前后对象差集。
- 首次装配 gFfZCYzy 缺 Playwright，修正本票依赖相对链接。dyVBgJry 先证实混合首交正式选片和跨章补镜备选均接受同一图片。Gv11Dndt 首次固定角色参考缺来源连线，保存 422，补真实来源边和输入顺序。QXrBPsR8 原件 f4b194fd 经撤档案照、撤定妆照，9 → 8 → 7。配对删除因在途任务 409，复验先放行受控分镜、等成功，并取消等待前场的任务，查回 cancelled 后再开始文件联验。
- 复建在无业务环境文件的本票树，启动一次性 MySQL 8.0.39（127.0.0.1:33264，空库 jellyfish_check_s12b64_时间戳）及私有 MinIO（127.0.0.1:39364，jf64-时间戳，受控测试凭据 synthuser / synthpass）。清空继承环境，独立 TMPDIR，DATABASE_URL 与 CANVAS_BROWSER_DATABASE_URL 指向同一异步 MySQL 连接，配置对应 S3_ENDPOINT_URL、S3_BUCKET_NAME、S3_ACCESS_KEY_ID 和 S3_SECRET_ACCESS_KEY，S3_REGION_NAME=us-east-1，S3_ORPHAN_CLEANUP_SCOPE 为空，MCP_ENABLED=false，CANVAS_BROWSER_PRIVATE_BUCKET=1，PLAYWRIGHT_CHANNEL=chromium，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，CANVAS_TEST_PYTHON 指向虚拟环境解释器。backend 下运行 python init_storage.py，根目录执行 `node front/tests/deliveryScope.browser.mjs --cross-files`（37464 / 37564）。本轮装配 `bash /private/tmp/jf12-64-run`。
- 合入 028f45568 至 b978c6c7b。FF70cBKd 原件 5134d4af 至零使用，误按上传文件名 cross.png 定位按钮超时，改读服务返回名 cross。FMdYCQeV 乙确认 ac325447 后 API 已返回 200，监听器按后端地址匹配遗漏代理请求，改按文件路径和 DELETE 匹配，未将此次受理计作已释放。
- iW8TO2yX 完整退出 0，三项实证。原件 e1bf9548 与发布到资产库的独立副本 172e4c53 同字节。逐次撤下演员档案照、定妆照、配对方案及首交画布（正式图片选片和来源卡）、另一章固定角色参考、备选图片选片、补镜画布，9 → 8 → 7 → 5 → 4 → 3 → 2。配对两端均 404，移除甲后只归乙，乙内容卡和自由画布仍占两处。再删乙画布及自由画布，2 → 1 → 0。独立会话逐步重读位置、归属和资格，原件和副本字节保持，非零时删除均 409。
- 零使用后乙项目文件页主动确认 200。实际 Worker 仅释放 files/e1bf95488ea84340bbe18771f4ab9df9.png，样本无独立缩略图，原件下载 410。重放 200，记录、受理时间和桶差集无二次变化，副本仍可读。受控端制样完成后生成零增量。前端 typecheck、语法和差异检查通过，定向 ESLint 零错误、52 条日志警告，保留 Vite CSS、动态导入与 Node 弃用警告。仅增测试与证据，未跑全仓回归。
- S01b 18 无新增智能执行、生产引用、查询、迁移、公共模型或 OpenAPI 变化，业务判定不读 Trace。S02g.2 第 20 票切表后复跑上述命令，重核等待取消、运行结算、配对删除、逐处资格及 Worker 重放。

- 533d55a6b 证据核对。iW8TO2yX 同一原件九处至零，副本保持。末次受理依原版语义。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 533d55a6b 补验。5N7Qujcu 双项目 d2544d12 逐处降至两处，移除甲仍两处，继续至一处、零处，仅清目标键。 首败与复建见[补验索引](../evidence/final.md)。
