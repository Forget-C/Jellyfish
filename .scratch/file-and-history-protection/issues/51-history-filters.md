# 51: 历史快捷筛选和排序

**What to build:** 筛出未选旧版、来源已删、大文件及日期以前的结果，区分未知值和零字节。（S12b 用户故事 52、53、54）

**Blocked by:** 39, 50

**Status:** ready-for-agent

**规格对照**　G-01

**验收边界**　从项目文件、全局文件管理或画布成果的适用入口走真实浏览器与公开 API，配隔离 MySQL、私有对象存储。实际受理后以 Worker 结果和独立重读核对。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 逐项核对未使用、仅历史、未选用的历史成果、来源卡已删除、未使用大文件和指定时间以前生成的筛选结果。
- [x] 按生成时间和大小排序，区分未知时间、未知大小和零字节，排序和预览不带出隐藏资料。
- [x] 未选用、闲置已久或来源卡退出不能直接授予删除资格，另一位置在用的结果仍能看到获准的保护原因。

## Comments

- 前置 39 的 HxbFPVpN 已从画布进入目录并区分仅历史与使用中，50 的 t50.x5pTPO 已对照跨画布状态、授权和分页，t50.Vl5TdX 还核实了删除中的排除。51 沿用这些入口与已有快捷条件，核对 Chromium、公开 API、空 MySQL 8.0.39、私有 MinIO、真实 Worker 和回环制样。筛选、排序和预览不申请删除。
- 首次 t51.JNn4YT 本票依赖相对链接失效，Vite 未启动，修正本票副本后重跑。t51.A30i3A 按大小降序每页一项，第四页误返生成图 956f5c6a，应为零字节 e71077d7。按已获准的测量值排序，未知值两方向均置尾，同值按文件 ID 升序，分页后只装配本页。t51.PGpZVP 通过。t81.HQH80l 浏览器找不到文件排序，5119d6a13 将四种排序接入两目录共用的「时间与大小」，默认仍为最近更新优先。
- t51.gS4XG6 项目 d59e4102、画布 936e2155，生成两图 14729cf1、aa5068f8，上传副本、零字节和大音频。四种排序、时间上下限、零字节预览、受限读者的生成时间隐藏、未使用大文件均通过。制样 1 次，文件管理新增 0。两入口各 10 视口 × 中英 × 两主题，检查弹窗和页面宽度，模拟触控及键盘，不覆盖 67 全矩阵。t81.Dz5mmn 旧资料对照在空库 jellyfish_check_s12b51 通过 1 项，项目和全局两个方向均将未知大小置于零字节及已知非零之后，未知大小由公开 API 验证，未单独拍摄浏览器样本。
- 合入 42 后 t81.qvwzwZ 项目 4e859e4e、画布 56770dbd，重新生成后仅历史、未使用和未选用命中 9146b452。删除来源卡后仍显示 4 件，其中 76643f55 另有使用，预览显示使用中 1 处，任务可打开，重读原件一致。排队后的运行和保存阶段也保留保护。两个浏览器脚本均退出 0。
- 复建按 backend/tests/support/file_media_access.py 使用无业务 .env 的工作树，独立端口及空库桶，另启 python -m app.task_worker。每个脚本单独重建，根目录运行 node front/tests/fileRanges.mysql.mjs、node front/tests/fileCanvas.mysql.mjs。旧资料验证使用独立本机测试桶和另建的 jellyfish_check_s12b51 空库，在 backend 设 JELLYFISH_TEST_MYSQL_URL，执行 python -m tests.isolated_mysql migrate，再执行 JELLYFISH_TEST_STORAGE=1 python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py -k legacy_thumbnail。
- S01b 18、S02g.2 20 交接。GET /api/v1/studio/files 的 order 识别 generated_at、size_bytes，沿用 is_desc。8000 被其他会话占用，临时将本票抓取目标改到已核实的独占 52251，运行 pnpm --dir front run openapi:update 后还原端口，逐文件排除仅多一行的生成差异。OpenAPI 与生成客户端仅变更 order 说明。排序需对所有获准候选核对测量值，大目录性能未压测。复用 TaskQueries.files_locations，没有新增任务查询接口、引用、任务字段、公共模型、迁移和 Trace 判定。任务切换后同版重跑上述用例，复核输出来源、授权、时间和跨位置保护。
- dec50e3c4 已合入集成 380f6a29c。自动审批先因疑似删除测试拒绝同步之后的集成线，核实 2dc396e21 只新增测试并固定提交后，仍因 62 的撤销改动超出本票授权被拒。保留本票结果，交集成方合并后复验。
- uv run pylint app 10/10，uv run pytest -q tests/test*file*.py -m 'not integration' 为 25 通过、1 跳过、16 排除。pnpm --dir front run typecheck、node --check 和 git diff --check 通过。定向 ESLint 仅脚本两处既有 console 警告。

- 审查复验。86b0a3528 在分页与跨页全选前核对逐件可见报告。范围外项目报告的 SQLite HTTP 夹具由仍命中 clip 修复到移除报告后才重新命中。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 补验。t51.wsT6CJ 画布筛选、采用及运行中保护，旧缩略图专项 1 通过。t51.K3esWl 在整分钟填值报 Malformed value，脚本不变，新样本 t51.tHcOCu 两目录各 40 组通过，未复现同秒值，不能判定首败已修。 首败与复建见[补验索引](../evidence/final.md)。

- 98d6adeda 核对。G-01 t51.aBUNSq 独立会话相对地址无效，改绝对回环地址后新库 t51.MWBBhp 退出 0。组合筛选命中两件，未选历史一件，错标签为空。大音频新增内容卡后退出结果，删除 409。未知大小和零字节分列，时间及大小双向排序未知置尾。旧登记以隔离合成件一行大小置空制样，组合查询经公开 API，浏览器核对提示、预览及删除，管理新增生成 0。 见[复验与限制](../evidence/final.md)。
