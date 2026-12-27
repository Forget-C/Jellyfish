# 51: 多任务取消与迟到

**What to build:** 分别显示本地和远端进度，取消不承诺停费，迟到不改当前输出。（S10a 用户故事 82、83）

**Blocked by:** 43, 46, 48

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　F-05

- [ ] 分别取消一项和多项已受理任务，覆盖排队、生成中以及远端取消中、已确认、未知等返回。
- [ ] 按卡展示本地与远端状态，不能把已停止本地跟踪解释成已停费。未选择的任务继续，重复取消不产生新运行。
- [ ] 让取消后成功结果迟到，核对当前输出、实际引用和已有选片未被覆盖，完整可读项按真实资格与状态处理。
- [ ] 任务中心及重开后仍能检查取消决定和可核实结果，生成、查询与取消请求分列。

## Comments

S10a 部分验证，沿用 43、46、48 已有切片。公开边界为画布预检、集中受理、生成控制逐节点取消、任务状态、运行快照、重开和提供方 HTTP 实收。没有替代任务服务或查询数据库作为验收。未覆盖既有选片、下游已采用引用、全部主题、撤权交错、任务中心抽屉操作及真实费用，不能签收整票。

- 初轮测试脚本重名声明，修正后批量重做读到空回执。单卡紧邻提交复现 HTTP 500，既有批量也复现第二项 unknown。MySQL 1213 出现在受理锁事件头，批量保存点回滚又报 1305。Worker 写事件的外键检查需要画布行共享锁。非媒体成功发布之外的画布任务事实现在也在事件头之前取得 MySQL 画布行共享锁，与受理、发布顺序一致。同画布写入可能等待事务提交，未作耗时或无死锁保证。另将断线回执的“待核实”定位到回执文本，避免与卡片状态重名。修后 3 项受理，首败转为无法勾选真实任务。
- c30f94187 在独立空库 MySQL 8.0.39 下运行 node front/tests/productionDrawer.browser.mjs。以 CANVAS_BROWSER_DATABASE_URL 指定独立临时库、CANVAS_TEST_PYTHON 指向虚拟环境 Python，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，端口 18341、19341。浏览器、临时文件存储、真实 Worker 与受控 Vidu 路径通过，增强断言轮画布 2f44b1de33995492be4b06b4a8f8a358。原有 5 次生成、3 次查询、3 次下载后，3 张有旧成果的卡重做，取消正在外发和排队的两项，重复取消排队项，无新增运行。第 6 次生成的取消获 202，任务中心公开状态为 accepted，放行迟到成功后为 unconfirmed，未下载。未选项完成，重开核对本地已停和排队未发送。第 8 次生成单独取消获 204，远端 confirmed。累计生成 8、查询 5、取消 2、下载 4。取消项原输出保持不变，结果只证明受控 HTTP 行为。
- TypeScript、四个改动组件 ESLint 与 git diff --check 通过。保留 Vite CSS 嵌套、动态导入与 Node 弃用警告。无公开契约或迁移变动。
- 在 backend 运行 pytest -q --tb=short tests/test_{canvas_submission_recovery,generation_canvas_video,generation_canvas_images,remote_media_task_events,task_worker_access,approved_canvas_generation,generation_canvas_runs}.py -k 'not mysql'，164 通过、19 未选，另 16 个 test_task_worker_access 用例因沙箱禁止监听回环而初始化失败。合入 f7d8488f5 后在 871e35819 允许本地监听，重跑 test_task_worker_access 和 test_generation_canvas_images，50 通过、3 未选。相同隔离方式复验整条浏览器旅程通过，画布 a7ca72fa555057e69a7ccaf6aa5e1b86。未做全量和锁等待压测。
