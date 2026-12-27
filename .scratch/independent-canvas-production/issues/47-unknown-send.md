# 47: 无法查回的请求

**What to build:** 列明费用风险，分别支持等待、停止跟踪及另行授权，原决定可追溯。（S10a 用户故事 73、78、79）

**Blocked by:** 46

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　F-03

- [ ] 提供方可能已受理且不支持查回时，展示待核实、原请求及可能已收费的风险，禁止自动发起新生成。
- [ ] 分别选择继续等待和停止跟踪，实收均无新增生成，停止跟踪不显示为远端已取消。
- [ ] 用户明确承担风险并另行授权才可创建新尝试，重新核对输入和资格，原记录和决定仍可追溯。
- [ ] 重开或重复提交原请求不再请求生成，后续查回结果仍能辨认属于哪次尝试。

## Comments

S10a 补验 F-03，依赖 46 已合入。复用已确认的独立画布保存、预检、单卡与范围提交、运行停止和重读入口。实际 Worker 通过受控 HTTP 传输调用不支持按外部任务号追查的 Kling 3.0，模拟接收后断线。文件存储隔离，未取回媒体。首败为待核实记录未告知可能已收费。

- 6420e4c2a 增加两个可选字段。预检返回 duplicate_charge_task_id 时，单卡提交可附 acknowledge_duplicate_charge_for_task_id 指向同一任务。省略时旧请求摘要不变。20315ecc5 绑定新预检、原任务与新授权，保留旧运行和新运行之间的关联。ed9aa8f82 合入 56 后核实 OpenAPI 等于集成版加上述两处，未增加迁移。
- 原请求实收生成 1，等待、重启、重放、停止跟踪、批量、无确认、错误任务号、旧预检均无新增生成。新预检明确授权后新增 1，重放返回相同新回执。两次合计查询 0、远端取消 0、下载 0。运行历史保留原任务已停止跟踪及新任务授权来源。继续等待保持原任务待核实，不单独写入等待点击记录。停止仅结束本地跟踪。
- 在 backend 指定独占 MySQL 8.0.39 空库 jellyfish_check_s10a47_随机后缀的 JELLYFISH_TEST_MYSQL_URL，执行 python -m tests.isolated_mysql migrate 和 python -m tests.isolated_mysql pytest -q tests/test_canvas_submission_recovery.py。合入 56 后 SQLite 与 MySQL 共 6 通过，临时容器已停止。前端合并前 pnpm run typecheck 通过。未验证此交错的真实浏览器操作、远端迟到回执、真实费用与外部存储。
- backend 执行 python -m pytest -q tests/test_generation_canvas_runs.py tests/test_generation_canvas_selection.py tests/test_approved_canvas_generation.py -k "not mysql"，48 通过，14 未选。
