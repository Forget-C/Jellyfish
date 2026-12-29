# 22: 主选与备选拍法

**What to build:** 按整镜和片段独立保护正式选片，切拍法、调序、移卡后单独验证只剩备选的原件。（S12b 用户故事 31、32、33、90、95）

**Blocked by:** 20

**Status:** ready-for-agent

**规格对照**　D-02、D-06

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 按整镜与制作片段分别设置当前和备选拍法的正式选片，检查具体结果、拍法和制作位置。
- [x] 构造仅有备选选片的原件，切换当前拍法、移除来源卡或调整顺序后仍拒绝删除，切回仍可播放所选版本。
- [x] 只解除指定位置，另一拍法保持。缺失时不自动改用最新输出。

## Comments

- 以 `6dc1c95e2` 为审查基线。前置 20 已核 `ZvL6hBM7` 和 fileResultItems 的逐项另存、采用、换输出、删卡、409 及文件反查。测试前按 D-02、D-06 核定浏览器从配对画布选片、切换、播放及反查，公开 API 重读位置与删除资格，独占 MySQL、MinIO 和 Worker 复建 S09b 首交及 S10b 47 的两组主备视频，文件入口生成调用必须为零。
- 环境首轮 xuv4gBvV 误沿用 21 的存储映射，被端口占用拒绝，改独占 39322。整镜 uwIFh3uq 首败，重做后原版 896fab06 只有主选，详情误报 card_content，visible_usage_count 为 1、usage_count 为 null。原因是保存时按位置登记 pick，读取只按卡片归并，登记也无法核实。沿用保存清单及原登记键，在卡片摘要中区分正式选片，全局用途按拍法与制作位置展开，逐项核实，不匹配登记仍保留。首轮 gzrfqX93 整镜通过，备选 16c864f3 删来源后仅一处，切换连播 16c864f3、46ee9c59，切回 98007640。
- 缺件夹具首轮 PFr1efZC、5U49drEe 将生成视频按上传路径查找，MinIO NoSuchKey，控制接口 500。改从隔离库按合成文件 ID 找到实际登记的 generated/ 视频键，临时转存、恢复。仅测试夹具读取，断言使用公开界面和接口。
- 复建按 20 环境，每次重新建 MySQL 8.0.39 空库 jellyfish_check_s12b22_时间戳（33222），MinIO 私有桶 jf22-相同时间戳（39322），绑定 127.0.0.1。无业务 .env，设置独立 TMPDIR、CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_BROWSER_PRIVATE_BUCKET=1、S3_ENDPOINT_URL、S3_BUCKET_NAME、S3_REGION_NAME 和隔离凭据，先初始化桶。Node 24、Chrome、FFmpeg，依次独立运行 `node front/tests/planShot.browser.mjs --official-range --file-picks` 和 `node front/tests/planShot.browser.mjs --official-whole --file-picks`（41222、51222）。
- S01b 无新增智能调用、采用、阻止或恢复逻辑，判定未读 Trace。S02g.2 未改任务读写、迁移或持久引用，未新增生产查询。OpenAPI 的 CanvasFileUsage 和 FileCanvasLocation 增加 selection，后者另增可选 alternative_id、position_id，原登记键不随位置对外输出。隔离树以 FastAPI app.openapi() 导出并运行 openapi:gen，确认仅上述两个 schema 改变，去除生成器多余尾空行。任务表切换后复跑两条命令及 21 外部选片，重核历史与当前输出分界。未覆盖历史实际释放、真实模型质量及全量布局。
- 合入 82c801ffc 后，局部替代 IM86I6Tm 退出 0。画布 37126a80 镜头 9291d715。主拍 c49dd9ca、4196a7b9、dbb0f2f5，备选 76581f99、7af0e8ee 替代前两段，共用末段，首段重做 0fee31f6。备选首段运行 e42039d6、任务 07c7072e，删来源后仅剩备选 e464fd9a 位置 c3cc361d，文件详情返回对应镜头。切换和切回依次实播，调序后位置身份保持，单独解除主拍首段后只该原件归仅历史，备选仍一处，10 次申请均 409。准备分析一次，视频创建、查询、取回各 6 次。
- 整镜 omNNZLh6 退出 0。画布 606e7989 镜头 37f9cb77。切换后实播 54694fe8、e72e4ada，切回 0a4adead，首段重做 b4b740ca。备选首段运行 0ee27d5c、任务 5d466cac，删来源、切换、切回、调序和解除主选后仍定位备选 4eaf6ad6 位置 ccfea9c0，仅一处，文件入口反查成功。8 次申请均 409，准备分析一次，视频创建、查询、取回各 4 次。
- 两组分别暂移旧主选原件，均提示选片原件读取失败，无替换视频，选片保持。恢复后全量核 6 和 4 份原件字节，任务、运行与各类受控调用未增加。仅历史不代表已可释放，409 另有原登记与历史保护，不据此断言单独物理保护。typecheck、旅程测试 3/3、node --check、git diff --check、隔离 uv run --offline --no-sync pylint app（10.00）通过。ESLint 无错误，证据日志 5 条警告（新增 1）。保留 Vite CSS、动态导入和 Node 弃用提示。全量回归由集成线统一执行。
