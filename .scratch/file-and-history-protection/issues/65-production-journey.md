# 65: 交付试拍到原件交接

**What to build:** 从四版试拍经备选、取帧、送验和增量重分段到接管交接，释放后独立试拍和旧结论不变。（S12b 用户故事 28、31、32、41、50、90、100）

**Blocked by:** 29, 30, 45, 48, 49

**Status:** ready-for-agent

**规格对照**　J-02

**验收边界**　由真实浏览器走公开 API、隔离 MySQL、私有对象存储及实际 Worker。用 S05b、S09b 及 S10b 可复建的同版业务成果，缺失路径单列待验。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [x] 接收 S10b 第 72～75 票完整、部分续拍、双来源以及接管恢复四路实际交付样本，重建位置、采用与解除清单。未具备路径分别待验，独立试拍只作对照。
- [x] 对照 S09b H-02，在配对画布串联四版生成、保留备选、固定取帧、另存送验、增量重分段和接管后的原件交接。各步骤都能重读，迟到结果不认领新位置。
- [x] 释放合格历史输入及旧版后，正式选片、独立衍生、其他材料和独立试拍可用，旧报告、运行结论及当时来源不变，失去复看的材料有标记。

## Comments

### J-02 交付与旧版清理

- 审查基线 `6dc1c95e2`，本票起点 `efbc06092`。写测试前沿用 Chrome、公开 API、隔离 MySQL、私有 MinIO、实际 Worker、本机受控提供方。核对 29 y0qNs796 迟到轮询未迁入新位置、30 qW5EQEMT 发布接管只归档一次、45 U8hrrUvq 历史输入清理和运行重读、48 ZZUKBanb 旧材料身份与重验、49 gY7Fs48G 源视频清理与独立帧和音轨。保留这些入口的缺证与原分母。
- 75 首轮 68IOMGOa 在 S09b H-02 重分段后失败。选片进入备选，文件位置增加 alternative_id，旧测试仍要求与主拍法逐值一致。xN20MBJf 初次取备选 id 得到 undefined，按 ShotAlternative 的 alternative_id 比对，其余位置仍逐值核对。各路选片从文件详情反查唯一选片画布，不可申请删除，DELETE 409 后重读完整详情。
- 复建使用 Node 24、Chrome、FFmpeg、隔离依赖和空环境，无业务 .env。每轮独立 TMPDIR、MySQL 8.0.39 空库、MinIO 私有桶，临时凭据 synthuser / synthpass。DATABASE_URL 与 CANVAS_BROWSER_DATABASE_URL 指向同一回环异步连接，CANVAS_TEST_PYTHON 指向隔离解释器，CANVAS_BROWSER_PRIVATE_BUCKET=1，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，MCP_ENABLED=false，S3_ORPHAN_CLEANUP_SCOPE 为空，设对应 S3_ENDPOINT_URL、S3_BUCKET_NAME、测试凭据和 us-east-1。backend 执行 python init_storage.py，根目录运行下列命令。每轮服务退出回收容器。
- 72、73、75 首两轮用 33265、39365，库 jellyfish_check_s12b65_秒时间戳，桶 jf65-同时间戳。分别执行 `node front/tests/planShot.browser.mjs --corridor-first`、`node front/tests/deliveryScope.browser.mjs --resume-production`、`node front/tests/planShot.browser.mjs --resume-resegment`。73 EmqmuZpk 退出 0，原稿与新稿选片 1a982610、26adfd9a 分属各画布，原图 d59fb909 在两方案和两画布均可重读，补场保留手改和原选片，后段缺文字与衔接帧仍受阻。
- 74 沿 17 的 27401/27405、27411/27415，库 jellyfish_check_s10b74_时间戳，桶 jf17-时间戳。执行 `node front/tests/planCastingDelivery.mysql.mjs --casting-journey`，第二轮追加 `--library`。hMCNlyJU 候选 bfa56fb3 属 4b2d0fe8，Z9Pa4JRd 资产库副本 394b2626 属 0a78a5f9。两次均退出 0。撤下手工输入、撤销方案换图后选片、字节、已完成运行保持，双主体和翻窗分别核查实收。
- 释放及 75 复验沿 47 的 33247/39347、jellyfish_check_s12b47_时间戳、jf47-时间戳，每次重新建库建桶。执行 `node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --delete-report`。hfOKu8M4 退出 0，第一版 e1d1911d、第三版 3889fd3c 已清理，独立画布选片 c80ddcbb 仍不可删除，画布、运行及视频字节保持。
- 72 76GucDIx 退出 0，独立试拍 973ce823，首交 5b7c8b69 修订 15。前段第二版 82e2af24 另存送验并保留选片，第三版 3b893510 第七秒固定帧 149acf5d，后段选片 05257500。第五版 1d993603 未替换选择，报告 b631175d 和 01113fa0、八份制作回执及原件字节可重读。
- 75 第三轮 7SeR3DTr 已通过备选位置断言，在编辑权接管后等待四次故障超时。原注入只覆盖目录存储，私有桶少一次写入后丢回执。合入 3739c1e88 至 d5374778f 后，仅对 65 隔离桶沿用 30 的写入包装，在真实写入后触发受控 save 中断，不改变生产存储或接管路径。75 回到 33265/39365；实际复建用 `bash /private/tmp/jf12-65-run planShot.browser.mjs --resume-resegment`，释放用 `bash /private/tmp/jf12-65-release planShot.browser.mjs --five-versions --history-check --file-impacts --delete-report`。
- 75 sPGAdNgm 退出 0。画布 333de9b2 修订 4，蓝片 fe90bac1 位于备选 31db80ff，绿片 f6749517 保留后段选片，两项均 retain。红片 54ffe1c0 接管后仍属旧位置，无选片。轮询、下载、保存、发布各中断一次，迟到 Worker 完成后仍三次视频提交、六次查询、四次下载。固定帧 1293ff8d 后段预检不变，删除 409，报告 149de90c 和三次运行保持。
- Dsx2qBdV 清理第一版 98853ac2、第三版 b128d39a 后，新增的运行全量比对失败。实见两份输出增加 output_deletions 记录并改为 available=false。沿 44 的契约只对这两份输出明确要求 deleted 和不可用，其他内容保持原值。
- p4hzhQY4 完整退出 0。本人逐件纳入，Worker 仅清理第一版 3fff0b76、第三版 ec2823d4 两个对象，下载 410。第二版选片 9108dcb7、第四版、独立试拍 04af438f 的选片 d7ae8cd9 和固定帧 daeb2128 均保持。固定帧仍指向第三版，后段预检仍用该帧。旧报告、任务与运行结论保持，缺失标记明确，文件管理与清理新增生成零次。
- 证据按各自真实画布计。72、73、74 双路、75 和释放分别制样，未在同一画布连续跑完四版、增量重分段、接管和历史输入释放。历史输入沿 45、独立音轨沿 49，未加计本票同库覆盖。未复验全布局或全仓。票树日志 /private/tmp/jf12-65-{72-b,73-b,740,741,75-d,release3}.log。Python 夹具编译、productionJourneys.test.mjs 3/3、前端 typecheck、差异检查通过，定向 ESLint 0 错误、100 条日志警告，保留 Vite CSS、动态导入与 Node 弃用提示。
- 仅旅程与隔离故障夹具。S01b 18 智能任务采用、阻止和恢复不变，业务不读 Trace。无新增生产引用、查询、迁移、公共模型或 OpenAPI。S02g.2 20 切换后同版复跑上述入口及 29、30、45、48、49，复核选片与任务结果身份、迟到归属、运行删除标记及独立帧来源。

- 533d55a6b 证据核对。四路原样本保留。533d55a6b 的 5yokR6DG 补四版到分段、接管和额外确认释放，独立画布承接帧，未在该轮另拍独立视频或释放历史输入。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。

- 98d6adeda 核对。J-02 dhnC3uZ3 首轮通过。065b25ef 四版后保留第四版备选、固定帧 64ffcfcb 和后段选片，第一版另存送验后解除。重分段与接管后迟到件未选。同章独立画布 2cf0386e 承接帧并另拍八秒视频，选片 a47b1965 独立且前后删除均 409。本人纳入第一版后只减一键，下载 410、重放 409。独立视频、其余五条视频、帧、两画布、报告和运行结论保持，管理清理新增生成 0。历史输入另见同版本 45，未合算为同库。 见[复验与限制](../evidence/final.md)。
