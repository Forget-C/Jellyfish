# 37: 选片、换图与删除竞争

**What to build:** 在四版试拍和局部换图中交换新增使用与删除受理的先后，拒绝冲突方且不留下半套引用。（S12b 用户故事 27、65、72、96）

**Blocked by:** 18, 24, 31

**Status:** ready-for-agent

**规格对照**　H-03

**验收边界**　经同一公开 API、隔离 MySQL、私有对象存储和实际 Worker 控制请求先后，另用获准会话从业务入口重读。区分真实并发与顺序操作。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [x] 对照 S09b I-09 和 S10b 第 66 票，在四版试拍和局部换图中分别控制真实竞争先后，覆盖制作选片与场次换图。
- [x] 使用先成立则拒绝删除并保留有效引用。删除先受理则拒绝新选择，不留下半组换图、错误回执或悬空关系。
- [x] 另一获准会话独立重读方案、画布、选片和文件状态，逐项核对有效原件。仅串行操作时单列缺证。

## Comments

### H-03 真实竞争

- 审查基线 `6dc1c95e2`，实施起点 `ff446b09c`。先核对 18 的候选 yWMGeQ3o、跨项目 aJQjd6KC 窗右换图，24 的 4TiTybCC 四版选片及固定图，31 的 kRRmvxkt 选片撤下后删除和旧保存拒绝。S09b I-09 反向串行及 S10b 66 确认后拦截不计同时排队。
- 写测试前沿用公开 API、Chrome、隔离 MySQL、私有 MinIO 和实际 Worker。复用 personLockRace，仅用 MySQL 行锁控制两请求抵达先后，看到同表等待线程 1 再到 2 才放行。结果经另一浏览器会话重读，不从数据库推断。历史成果和套内成员可能已有保护，另造项目直传视频及本镜直接选图，区分删除先排队和删除先受理。
- 首败为旅程不识别三参数。补入口后 `node --test front/tests/productionJourneys.test.mjs` 3/3。JbAwf3WV 第一版 b5ce3077 保存 200、删除 500，后端报 MySQL 1213，删除事务持有项目排他锁等待原件，保存先取得原件后登记用途需要项目外键共享锁。单件删除核权改用项目共享锁，仍阻止项目写入，保留项目顺序、原件排他锁及锁内重核，不吞死锁或重试写入。
- 2mLIfa6i 退出 0，方案 ee15e598、画布 62fe77b0 四版先验用途 0/1/0/1，第三版提取 b875b467。第一版 2e694a28 由历史改选及外部片 8ee53cd3 先选均 200、删除均 409，成功保存以原请求号重放不增修订。直传 da798c16 先删 200，旧选择 422 INVALID_MEDIA_FILE，重放删除和旧保存后仍 pending、下载 410。原选片字节相同，整份画布与方案无误改。含独立试拍在内受控视频创建 5 → 5。没有受理仅历史成果，后续释放资格改变后须复核该分支。
- PTEP4EQj 候选建档先换，窗右 afa78030 方案 eb7d32ef 修订 21，画布 c6d24231 增量到 3，删除 409，新增卡及撤销后重读通过。该轮尚未加入本镜直传竞争。4Aufq7Lr 跨项目导入时选择江涛按钮重绘后脱离 DOM，7 秒超时，竞争未执行。竞争旅程改用已有 18 秒等待。
- 复建使用 Node 24、Chrome、FFmpeg、独立 TMPDIR、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。每轮 CANVAS_BROWSER_DATABASE_URL 指向回环 MySQL 8.0.39 33237 的新空库 jellyfish_check_s12b37_加时间戳，CANVAS_BROWSER_PRIVATE_BUCKET=1，回环 S3_ENDPOINT_URL 39337，S3_REGION_NAME=us-east-1，测试凭据及空桶 jf37-加同一时间戳，先执行 backend 的 `python init_storage.py`。逐轮从根目录运行以下命令，前端 41237，API 51237 或换图 41238。

  ```sh
  node front/tests/planShot.browser.mjs --frame-versions --file-versions --file-race
  node front/tests/planCastingDelivery.mysql.mjs --file-race
  node front/tests/planCastingDelivery.mysql.mjs --file-race --library
  ```

- PIhkU7s7 跨项目来源 78b02816、画布 4f8ac47e 退出 0。窗右套内图 59911b54 删除先排队仍因现有保护返回 409，换图保存修订 22。增量至 3，撤销后保留新增卡。再用同一方案的落地手势，直传 050b5750 删除先受理 200、换图及重放 409，下载 410，方案与整份画布不变。dad4b3c1 先换 200、删除 409，保存回执与独立读取一致，本镜使用一处，下载字节一致。两来源各分析一次，候选出图一次、跨项目零次，文件管理与删除新增生成调用零，direction_calls 无独立值。
- 后端 `uv run pytest -q tests/test_file_deletion_api.py tests/test_file_access_api.py tests/test_file_usages.py` 5 通过，16 缺少桶跳过。eh04mVQA 新建 33287 MySQL 和 39387 私有桶，设置 JELLYFISH_TEST_STORAGE=1 与 JELLYFISH_TEST_MYSQL_URL，`python -m tests.isolated_mysql migrate` 后 `python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py` 补验 16 通过。Pylint app 10/10。同步 ff1c6afb5 后复验删除、用途和 tests/services/test_file_cleanup.py 共 17 通过，typecheck 通过。定向 ESLint 0 错误、53 项日志警告。保留 Vite CSS 与动态导入、Node 弃用及四版 Worker 的 SQLAlchemy 回收连接警告。未跑全量或物理释放，竞争以受理为界。
- S01b 18 仅调整删除核权锁，智能任务采用、阻止、恢复均无变化。业务未读 Trace，独立观测待核。S02g.2 未增引用种类、生产查询、迁移、公共模型、任务字段或 OpenAPI，项目读取改为共享锁。切表后同版重跑上述入口，复核四版任务对应、两来源换图、在用拒绝、受理后旧保存与实收。
