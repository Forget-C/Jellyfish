# 56: 确认后新增用途或影响

**What to build:** 逐类新增归属、使用、任务、备注和报告，变化项重新核对，其他合格项继续，旧排除项不追加。（S12b 用户故事 65、66、67、96）

**Blocked by:** 55

**Status:** ready-for-agent

**规格对照**　H-02

**验收边界**　经同一公开 API、隔离 MySQL、私有对象存储和实际 Worker 控制请求先后，另用获准会话从业务入口重读。区分真实并发与顺序操作。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 在确认与受理之间分别新增空归属、隐藏引用、选片、借图、内容卡、换图和活动任务。变化项暂停，其他未变且已授权的项继续。
- [x] 另行新增备注、报告或改变原先同意的实质影响，展示获准变化并重新确认，不沿用旧同意。
- [x] 旧保护项后来可删也不自动纳入。独立重读实际文件和使用位置，失权项只给安全提示，无错误放行或错误解除。

## Comments

- 起点 cdea08631。核对 55 的 RawIXI0S 逐件受理、cCYTYm6R 主体和撤权，以及 FileBatchReview 逐件 DELETE、锁内重读详情和原件版本。沿用已确认的真实浏览器、公开 API、另一获准会话、隔离 MySQL 8.0.39、私有 MinIO 和实际 Worker，仅本地受控合成制样。区分点击后顺序写入、旧版本回放和两个真实事务排队。
- ZEFDedSd 首败。点击后暂缓请求，另一会话更改第三版备注，受理拒绝正确，但回执找不到「重新核对影响」。为非暂存的未受理项增加文件详情链接。新窗口只带原件 ID，按当前权限重读，旧核对不沿用。
- pvTwpYWq 实测退出 0。批量版本取自业务详情。c6553488 新增空归属仍是 0 处，e58ac478 新增隐藏参考受限时未知、获准后 1 处，ff5b1777 登记套内图后借图共 2 处，3472d0b1 新增内容卡、205a6925 换入同卡各 1 处，旧申请均 409，逐件重读详情及下载字节不变。借图需要有效套内图，未将其记作唯一保护。前述为顺序提交。
- 同轮配对画布 5d9ace4b，MySQL 文件行上任务先排入、旧批量删除 409。撤卡后红图 daf5cae8 只有任务 37bc6509 排队占用，再次拒绝旧确认，运行到历史计数 1→1→0。反向在画布锁挡住旧提交时先受理蓝图 26bfe162 删除，随后旧预检提交 409 PREVIEW_STALE。制样视频 3 次，管理调用增量 0。本路只核对受理，清理在混合清单单验。
- 复建按 25 的隔离条件，Node 24、Chrome、FFmpeg、每轮独立 TMPDIR、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，回环 33256 空库 jellyfish_check_s12b56_时间戳，账号可读 performance_schema，CANVAS_BROWSER_PRIVATE_BUCKET=1，回环 39356 私有桶 jf56-同时间戳。前后端 41256、51256。各自新建库桶串行执行 `node front/tests/batchProduction.browser.mjs --batch-input` 和 `node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --batch-review --batch-changes`。临时入口 bash /private/tmp/jf12-56-input 和 bash /private/tmp/jf12-56-run。
- S01b 18 不改变智能任务采用、阻止、恢复，不读取 Trace 判定。S02g.2 20 无新增业务引用、查询、任务字段、迁移、公共模型或 OpenAPI。切表后同版重跑两路，重点核对任务输入、排队与终态、历史选片及报告、受理与释放。
- OpR9vwUk 复验退出 0。3a4bb4a1 先在仅备注版本后送验，解除内容卡后新增报告 3e8e1e69 单独阻止旧同意，409。另一轮清单本人点击后暂停首个 DELETE，另一会话把选片改为 2008d124、修改 3a4bb4a1 备注，再发原三件。换下的 5f7dfd5e 变为需额外确认，未追加。原选片、新选片与备注原件均可下载。回执链接打开最新备注，纳入历史核对默认未勾选。独立上传 80ab7c0d 受理，实际 Worker 后仅少 files/80ab7c0d61ff49e8b7d9c57ef68c089e.mp4，旧请求重放 409，报告未变，文件管理和清理生成调用增量 0。纯新增备注与失权独立样本沿用 55，未将 API 顺序回放记作每项单独浏览器点击。
- pnpm --dir front run typecheck、productionJourneys.test.mjs 3/3、git diff --check 通过。定向 ESLint 0 错误、23 处测试日志警告，保留 Vite CSS、动态导入及 Node 弃用提示。57 增加批号后需同版重验本票混合清单回执与重放。

- 审查复验。ea2b6626a、b45b6a0a3 登记失败保留名单、允许核对原批号并重新读取，草稿跳过按本人原单记录未受理。t94.TaGglw 断线前后无自动删除，重开混合原单仍为两件。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 补验。batch-input 与 batch-changes 复验。先受理后旧预检 409，新增报告 cc292366 阻止旧同意，三件复核仅释放 febe86e6 对应键。 首败与复建见[补验索引](../evidence/final.md)。
