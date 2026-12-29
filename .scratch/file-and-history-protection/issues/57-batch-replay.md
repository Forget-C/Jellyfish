# 57: 批量断线与重放

**What to build:** 提交后断线、重试、改筛选并接收旧回执，只查回原申请内各件状态。（S12b 用户故事 55、68、71、78）

**Blocked by:** 55

**Status:** ready-for-agent

**规格对照**　G-02、H-03

**验收边界**　经同一公开 API、隔离 MySQL、私有对象存储和实际 Worker 控制请求先后，另用获准会话从业务入口重读。区分真实并发与顺序操作。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 在混合申请已受理但响应丢失时断线，重开、改变当前筛选并重试，查回原清单及分项进度。
- [x] 再投递同一请求，交错新旧回执，不能重复受理、回退进度、增加待删对象或重新执行筛选。
- [x] 按文件核对原授权和最终结果，后来生成、同名重建及先前被排除的原件均不变。

## Comments

- 前置 55 核对 d29a32e05、RawIXI0S 三件混合结果、Worker 实删一键及重放 409。确认边界为全局文件 Chrome、公开 API、隔离空 MySQL、私有 MinIO、实际 Worker、受控本机提供方与合成样本。9v3KGjDS 首败在已受理后丢响应，刷新并筛选 copy.mp4 无「查看删除申请」。
- 新增本人按入口查询的固定清单。登记仅保存具体 ID 及核对版本，不授予删除资格。批号逐件加锁，使用 55 的同一事务重核。保存点回滚拒绝项的中间写入，受理或拒绝后不再执行。未到服务端的件保留待核实。查回只读，只有已受理件从详情读清理进度，未把其他申请的删除推断成本次受理。
- R0Xnhn92 首轮通过。121024ca 内 6b625b7f 已受理且断线，e83ff802 新备注拒绝，291c26ac 未抵达。重开改筛选后仅三项。两次并发重投均 409，尝试追加排除件 409，Worker 仅移除 generated/c737f377658043adb6ff89d0e28133a6/0，另一管理员查无此单。原主体再开已删除。报告不变，同名新上传件、未确认项、待核实和受保护件可下载。
- S01b 18 无智能任务事件语义或 Trace 判定变化。S02g.2 20 新增租户根 file_deletion_batches 与迁移 b12034000001 → b12057000001，严格版本断言同步。新增文件 /deletion/batches/{batch_id} POST、/deletion/batches GET、DELETE 可选 batch_id 及 OpenAPI 模型和 generated client。无新增任务字段、业务引用或任务查询。切换后复验 55～57 三组清单、存储清理和迁移头。
- 根目录 Node 24、Chrome、FFmpeg，脚本 bash /private/tmp/jf12-57-run 创建 33257 jellyfish_check_s12b57_时间戳 空库、39357 私有桶 jf57-时间戳、41257/51257 前后端。执行 node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --batch-review --replay-batch。隔离环境 app.openapi() 导出并 pnpm --dir front run openapi:gen。12 个删除与租户查询测试、前端 typecheck、productionJourneys.test.mjs 三例通过，定向 ESLint 只有测试日志警告。
- 81340fb7a 已同步 750523480。56 同版回归 YCS5UIPC 通过，变更项重新核对后没有沿用同意，受理件 1ff2a0ca 唯一清除。复建 bash /private/tmp/jf12-57-check56，复用独立空库桶，端口按 56。57 gwUPUgrd 复验重复登记 409、空单 422、同名重建与待核实件保留，进度 GET 在 pending 时截留，关闭窗口、Worker 清理、重开已删除后再放行，过期响应不回退。重复 DELETE 是两次真实并发重投，非首次受理竞争。
- Pc2cMEwg 新增同主体第二单后，按第一单号重查却返回第二单。将偏移量改成 batch_id 精确定位，older_batch_id 串起当前入口下的更早申请，前端按号回看。提交回执也显示批号。
- bash /private/tmp/jf12-57-migrate 在独占 35257 的空库 jellyfish_check_s12b57migration_时间戳实测 FwSrT1D9，从空库升级到 34，再到 57，回退 34 后再次升级，两次均为 b12057000001 单头。首次 Pylint 提示 R0916，拆分主体核对和单件核对后通过。未独立重跑角色恢复业务、全量回归或项目页布局矩阵，由集成验证。
- pbTl8aNR 复验通过。caf484f1 三件分别为 07b7c9ac 已受理后丢响应、135510cc 拒绝、22b5af26 待核实。两次并发重投 409、清单重放 409、空清单 422、追加排除件 409。Worker 只少 generated/377afda03fa44d648c48915c88dcb387/0，已删除后释放旧 pending 响应未回退。另一管理员无单。另一会话同主体顺序插入 343d4772，按批号查回原三项不漂移，入口改项目查无此单，浏览器前后翻页不串单。此处是两张单交错读写，非同时首次登记。管理与清理期间受控提供方调用不增加。回到画布主动制样 45c3ed23 后再重放原单 409，字节与清单不变，无额外视频请求。未到达服务端的待核实件不自动重发。
- 按批号调整后 TS2550 报数组 at 超出既有目标，改下标，pnpm --dir front run typecheck、productionJourneys.test.mjs 3 例和 git diff --check 通过，定向 ESLint 零错误、14 个测试日志警告。后端 test_file_deletion_api、services/studio/test_files_delete、test_tenant_queries 共 12 例通过。

- 审查复验。ea2b6626a、b45b6a0a3 登记失败保留名单、允许核对原批号并重新读取，草稿跳过按本人原单记录未受理。t94.TaGglw 断线前后无自动删除，重开混合原单仍为两件。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。
