# 65: 交付试拍到原件交接

**What to build:** 从四版试拍经备选、取帧、送验和增量重分段到接管交接，释放后独立试拍和旧结论不变。（S12b 用户故事 28、31、32、41、50、90、100）

**Blocked by:** 29, 30, 45, 48, 49

**Status:** ready-for-agent

**规格对照**　J-02

**验收边界**　由真实浏览器走公开 API、隔离 MySQL、私有对象存储及实际 Worker。用 S05b、S09b 及 S10b 可复建的同版业务成果，缺失路径单列待验。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [ ] 接收 S10b 第 72～75 票完整、部分续拍、双来源以及接管恢复四路实际交付样本，重建位置、采用与解除清单。未具备路径分别待验，独立试拍只作对照。
- [ ] 对照 S09b H-02，在配对画布串联四版生成、保留备选、固定取帧、另存送验、增量重分段和接管后的原件交接。各步骤都能重读，迟到结果不认领新位置。
- [ ] 释放合格历史输入及旧版后，正式选片、独立衍生、其他材料和独立试拍可用，旧报告、运行结论及当时来源不变，失去复看的材料有标记。

## Comments

### J-02 交付与旧版清理

- 审查基线 `6dc1c95e2`，本票起点 `efbc06092`。写测试前沿用 Chrome、公开 API、隔离 MySQL、私有 MinIO、实际 Worker、本机受控提供方。核对 29 y0qNs796 迟到轮询未迁入新位置、30 qW5EQEMT 发布接管只归档一次、45 U8hrrUvq 历史输入清理和运行重读、48 ZZUKBanb 旧材料身份与重验、49 gY7Fs48G 源视频清理与独立帧和音轨。保留这些入口的缺证与原分母。
- 75 首轮 68IOMGOa 在 S09b H-02 重分段后失败。选片进入备选，文件位置增加 alternative_id，旧测试仍要求与主拍法逐值一致。xN20MBJf 初次取备选 id 得到 undefined，按 ShotAlternative 的 alternative_id 比对，其余位置仍逐值核对。各路选片从文件详情反查唯一选片画布，不可申请删除，DELETE 409 后重读完整详情。
- 复建使用 Node 24、Chrome、FFmpeg、隔离依赖和空环境，无业务 .env。每轮独立 TMPDIR、MySQL 8.0.39 空库、MinIO 私有桶，临时凭据 synthuser / synthpass。DATABASE_URL 与 CANVAS_BROWSER_DATABASE_URL 指向同一回环异步连接，CANVAS_TEST_PYTHON 指向隔离解释器，CANVAS_BROWSER_PRIVATE_BUCKET=1，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，MCP_ENABLED=false，S3_ORPHAN_CLEANUP_SCOPE 为空，设对应 S3_ENDPOINT_URL、S3_BUCKET_NAME、测试凭据和 us-east-1。backend 执行 python init_storage.py，根目录运行下列命令。每轮服务退出回收容器。
- 72、73、75 首两轮用 33265、39365，库 jellyfish_check_s12b65_秒时间戳，桶 jf65-同时间戳。分别执行 `node front/tests/planShot.browser.mjs --corridor-first`、`node front/tests/deliveryScope.browser.mjs --resume-production`、`node front/tests/planShot.browser.mjs --resume-resegment`。73 EmqmuZpk 退出 0，原稿与新稿选片 1a982610、26adfd9a 分属各画布，原图 d59fb909 在两方案和两画布均可重读，补场保留手改和原选片，后段缺文字与衔接帧仍受阻。
- 74 沿 17 的 27401/27405、27411/27415，库 jellyfish_check_s10b74_时间戳，桶 jf17-时间戳。执行 `node front/tests/planCastingDelivery.mysql.mjs --casting-journey`，第二轮追加 `--library`。hMCNlyJU 候选 bfa56fb3 属 4b2d0fe8，Z9Pa4JRd 资产库副本 394b2626 属 0a78a5f9。两次均退出 0。撤下手工输入、撤销方案换图后选片、字节、已完成运行保持，双主体和翻窗分别核查实收。
- 释放及 75 复验沿 47 的 33247/39347、jellyfish_check_s12b47_时间戳、jf47-时间戳，每次重新建库建桶。执行 `node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --delete-report`。hfOKu8M4 退出 0，第一版 e1d1911d、第三版 3889fd3c 已清理，独立画布选片 c80ddcbb 仍不可删除，画布、运行及视频字节保持。
