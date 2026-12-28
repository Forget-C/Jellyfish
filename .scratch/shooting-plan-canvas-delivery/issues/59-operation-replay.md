# 59: 重复提交与原操作核实

**What to build:** 重复首交和增量只生效一次，变更内容或重放已移除项不能借旧操作覆盖。（S09b 用户故事 21、93、95、106、107、108）

**Blocked by:** 47

**Status:** ready-for-agent

**验收边界**　沿用公开业务入口配隔离 MySQL，按需使用多窗口和隔离文件存储，比较各方回执、真实使用及独立重读。涉及在途任务时用实际 Worker 和本地受控提供方。交付不发起模型或媒体生成。

**规格对照**　I-01、I-02

- [ ] 双击首次交付和增量更新，同一主体、目标、操作和内容仅实际生效一次，重放能核实原结果。
- [ ] 以原操作变更范围、正文或目标，拒绝复用旧确认，已存结果和另一方案内容不变。
- [ ] 在画布删除或解除之后重放原成功请求，只能核实当时结果，不能恢复已撤下卡或旧制作归属。
- [ ] 对照原回执、正式重读和实际使用数量，不能用相同净卡数掩盖删后重建或重复登记。

## Comments

- 起点 ffaff77f5，快进至 37 的 4177382ae、45 的 daddd0578。真实首交点击同时经浏览器重发同一请求，首败为同操作返回 200、409，第二份无原回执。现首交、增量、拆合整组确认共用操作号，服务在章锁内核对租户、提交人、章节、方案、操作、正式版本和选择，原事务落回执。重放须具备当前访问权限，仅返回原结果。旧调用省略操作号仍走原校验。迁移 c09b59000001 接 c09b02000001，人物恢复保留唯一版本严格匹配。
- 每轮独立 MySQL 8.0.39、临时文件、Chrome、实际 Worker 与受控端。合入 45 后 `bash /private/tmp/s09b59.sh front/tests/deliveryScope.browser.mjs --retry` 通过，39759/39859，库尾 de1409a099。人工核定章 2ebb6443、方案 1af4d939 修订 7、依据 dbbc825e。首交操作 47aadcc8 得画布 0c3218d9 修订 1、镜卡 1d1397c5。删镜后增量操作 4d907eb2 得修订 3、镜卡 ee1a6222。两个按钮各由 UI 触发并在请求发出时经公开接口并发重发，同操作两份回执完全一致。删除后重放原请求仍只读原结果。对两次操作分别更换场次、修订、依据、目标方案及接口，10 次均 409。独立会话重读整份画布、两方案、空运行历史、文件 2c462824 的单处画布使用 99282e5b 均不变，原生成卡 3895938b 保留。
- 合入 37 后 `bash /private/tmp/s09b59.sh front/tests/deliveryScope.browser.mjs --restore` 通过，39747/39847，库尾 55854fc3dc。画布 5b7f5c70，镜卡 0877ba6f，重建生成卡 d1fc323d，修订 7 回执 ef4f92c8。补回镜头、删除生成卡、转移及解除后各次原首交重放与初始回执相同，正式画布不变，最后修订 10。
- 合入 45 后 `bash /private/tmp/s09b59.sh front/tests/planContinuityDelivery.browser.mjs --structure` 通过，37445/38445，库尾 733d07f440。整组确认操作 b18e3347，方案 bde91f70 修订 13，画布 2c03c9e4 修订 5。再次提交返回同一回执，三张新镜卡 7fa6c4a4、50d9c4c5、12c96cac 与旧卡、连线、声画顺序重读一致。用修订 5 替换原确认修订被拒绝。
- 合成样本准备分别见任务 1、受控分析 1。交付至重放和独立重读，任务及受控请求未增加。未测同一操作跨账号争用、带实拍或在途任务的重放、人物完整恢复演练及真实供应商，未观测用量未知。保留既有 Vite CSS 嵌套、动态导入和 Node 弃用提示。隔离 FastAPI 导出与 `pnpm --dir front run openapi:gen` 后仅 FirstDeliveryRequest 新增 request_id。前端 typecheck、三处变更 TS/TSX 的 ESLint、`uv run pylint app`（10.00）与 `git diff --check` 通过。
- 另用空 MySQL 8.0.39 库尾 5c5d7cd3f9，`alembic heads` 唯一 c09b59000001。`alembic upgrade head`、`alembic downgrade c09b02000001`、再次升级及每步 `alembic current` 均符合预期。人物恢复工具的 scope 在三步依次接受、拒绝、接受，未执行真实恢复。`alembic check` 未发现模型漂移，保留已有计算列默认值提示。
- 全量后端隔离环境执行 `uv run --frozen pytest -q`，3260 通过、280 跳过、5 条警告，耗时 38 分 49 秒。测试起于 4177382ae，运行中快进 45，随后保持工作树代码不变至结束。
- 保护提交 1c1b88e41 后合入 6418993a4，保留拆合与重新分段的画布修订、归属选择和共享设计。隔离导出后仅 FirstDeliveryRequest 增加操作号。复跑上述 --retry（库尾 a57c73d337，操作 bcb8dc52、359ca14b，画布 f766feef，文件 88362898）与 --structure（库尾 59879c6ba3，操作 5d8a1f15，画布 85e3eeba）均通过。
- `bash /private/tmp/s09b59.sh front/tests/planShot.browser.mjs --detach-segments` 通过，37546/38546，库尾 3758ed6dbc。制备合成色块选片样本任务 1→2、受控媒体及视频各 0→1。解除原归属操作 a6c6b23c，方案 b1791bfe 修订 10，画布 6eb94b82 修订 3→4。重放得同回执，改成保留归属被拒绝，独立会话核对旧卡、选片、验收连线、运行 fa3dceaf、文件 05c479ce 的两处使用和原件字节不变。交付与重放任务及各受控请求均无增量。
- 复跑 `uv run --offline --frozen pytest -q tests/test_tenant_requests.py tests/test_generation_canvas_saved_media.py tests/test_generation_canvas_shot_productions.py tests/test_canvas_access.py tests/directing/test_plan_video.py` 通过 54、跳过 4。
- b4f49d19f 合入后静态复验 typecheck、变更 TS/TSX 的 ESLint 与 Pylint（10.00）通过。再合入 07 的 c51065bc6，保留待处理工作和重放两组开关。复跑 --retry（库尾 8eb89325dc，首交 36f33608，补交 cfd11d5d，画布 db3bed6a，文件 1af8b417）和 typecheck 通过。
- 55d2f89c1 后同步 40 的 f576c5e9f。重新导出 OpenAPI 并生成客户端，相对集成仍仅 FirstDeliveryRequest 新增操作号。复跑 --detach-segments（库尾 d2d67f973f，操作 390a4b24，画布 58fcb8d4 修订 4，运行 634c115f，文件 6980bf3f 使用两处，任务及请求增量同前）、前端 typecheck、后端 test_generation_canvas_saved_media.py 8 项及 git diff --check 均通过。
