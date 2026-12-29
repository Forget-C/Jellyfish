# 57: 批量断线与重放

**What to build:** 提交后断线、重试、改筛选并接收旧回执，只查回原申请内各件状态。（S12b 用户故事 55、68、71、78）

**Blocked by:** 55

**Status:** ready-for-agent

**规格对照**　G-02、H-03

**验收边界**　经同一公开 API、隔离 MySQL、私有对象存储和实际 Worker 控制请求先后，另用获准会话从业务入口重读。区分真实并发与顺序操作。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [ ] 在混合申请已受理但响应丢失时断线，重开、改变当前筛选并重试，查回原清单及分项进度。
- [ ] 再投递同一请求，交错新旧回执，不能重复受理、回退进度、增加待删对象或重新执行筛选。
- [ ] 按文件核对原授权和最终结果，后来生成、同名重建及先前被排除的原件均不变。

## Comments

- 前置 55 核对 d29a32e05、RawIXI0S 三件混合结果、Worker 实删一键及重放 409。确认边界为全局文件 Chrome、公开 API、隔离空 MySQL、私有 MinIO、实际 Worker、受控本机提供方与合成样本。9v3KGjDS 首败在已受理后丢响应，刷新并筛选 copy.mp4 无「查看删除申请」。
- 新增本人按入口查询的固定清单。登记仅保存具体 ID 及核对版本，不授予删除资格。批号逐件加锁，使用 55 的同一事务重核。保存点回滚拒绝项的中间写入，受理或拒绝后不再执行。未到服务端的件保留待核实。查回只读，只有已受理件从详情读清理进度，未把其他申请的删除推断成本次受理。
- R0Xnhn92 首轮通过。121024ca 内 6b625b7f 已受理且断线，e83ff802 新备注拒绝，291c26ac 未抵达。重开改筛选后仅三项。两次并发重投均 409，尝试追加排除件 409，Worker 仅移除 generated/c737f377658043adb6ff89d0e28133a6/0，另一管理员查无此单。原主体再开已删除。报告不变，同名新上传件、未确认项、待核实和受保护件可下载。
- S01b 18 无智能任务事件语义或 Trace 判定变化。S02g.2 20 新增租户根 file_deletion_batches 与迁移 b12034000001 → b12057000001，严格版本断言同步。新增文件 /deletion/batches/{batch_id} POST、/deletion/batches GET、DELETE 可选 batch_id 及 OpenAPI 模型和 generated client。无新增任务字段、业务引用或任务查询。切换后复验 55～57 三组清单、存储清理和迁移头。
- 根目录 Node 24、Chrome、FFmpeg，脚本 bash /private/tmp/jf12-57-run 创建 33257 jellyfish_check_s12b57_时间戳 空库、39357 私有桶 jf57-时间戳、41257/51257 前后端。执行 node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --batch-review --replay-batch。隔离环境 app.openapi() 导出并 pnpm --dir front run openapi:gen。12 个删除与租户查询测试、前端 typecheck、productionJourneys.test.mjs 三例通过，定向 ESLint 只有测试日志警告。
