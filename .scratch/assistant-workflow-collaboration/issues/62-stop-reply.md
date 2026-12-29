# 62: 离开和停止回复

**What to build:** 关闭、刷新后查回已受理工作，停止另一轮回复不取消原任务。（S11 用户故事 91、92）

**Blocked by:** 57

**Status:** ready-for-agent

**规格对照**　I-01

**验收边界**　在真实浏览器和公开任务入口按原请求查回，隔离 MySQL、存储与实际 Worker 核对先后。分别记录停止、取消、已发、仍未知及新增实收。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 已受理设计后分别关闭助手、离开和刷新，原任务按授权继续，未决定的提案不自动采用。
- [ ] 在另一轮查进度时停止当前回复，之前的任务不会被取消，查回已受理和仍在执行的范围。
- [ ] 重连只补读原回复及进度，不新增推理、任务、制作或验收，独立重读可对应原工作。

## Comments

从 76626002b 核对 57，复用单场摄影受理与画布活动轮停止两项能力，快进 0628fc8d8 含 23 的提案展示。只加浏览器覆盖。Node 24.22.1、Chrome、专用 MySQL 8.0.39 容器 jellyfish-s11-i62，127.0.0.1:33562，每次独立空库 jellyfish_check_s11_i62_ 加时间戳、临时目录、私有测试存储，仅合成资料、本机受控提供方与实际 Worker。清空环境后传 HOME、PATH、PLAYWRIGHT_CHANNEL=chrome、JELLYFISH_BROWSER_OUTPUT、CANVAS_BROWSER_MYSQL_STARTUP_MS=210000，按 57 传 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 给摄影（39162/38162），画布改用 CANVAS_BROWSER_PYTHON、CANVAS_ASSISTANT_MYSQL_URL。

```sh
node front/tests/planAssistant.mysql.mjs --reconnect-camera
CANVAS_ASSISTANT_REPAIR_ONLY=reconnect CANVAS_ASSISTANT_TEST_API_PORT=38862 CANVAS_ASSISTANT_TEST_WEB_PORT=39862 node front/tests/canvasAssistant.browser.mjs
pnpm --dir front run typecheck
git diff --check
```

首败保留。5cd622b3 刷新后找不到本场临时受理文字。ShootingArt 的临时文字随离开清空，按标准「设计进度」查原号，助手重读原讨论。880e0b9f 关窗后新窗口编辑按钮禁用，按既有规则显式接管。8ea0fb08 关窗期间成功，独立库尾号 1798534468 只有一条方案讨论、一条摄影和前置章节分析。加强关窗前后实收断言时，零次记录字段尚未创建，读取 length 失败，沿用同用例空值处理。画布冷启动构建取消，复用独立页预热；392cd64e 已返回 200，测试忽略不了查询串而超时，改用路径匹配；一次建表超过默认 20 秒，复用隔离 MySQL 启动等待。保留 Vite 嵌套 CSS、动态导入及 Node 弃用提示。

62.2、62.3 自由画布通过。库尾号 1798534513，直接生成与助手生成各一版，助手原轮 98e74e87、运行 9a0cafd7、任务 806223e29b7f436585cddefa4efc198c。第二次生成已实收且响应未回，关闭再打开助手，另问进度。提供方收到问题后停止 a3e275be，独立重读原任务仍 running，此时最终结果未知。离开重开、放行原生成、刷新，提供方总实收保持 4 次，运行仍为两条，验收零次，原任务同号成功。MySQL 对应助手来源，停止轮 stopped 且回复空。随后手动检查触发修改提案，刷新仍待同意，实收不增、正式内容未动，明确同意后才改。对照 f3edd915 止回复三版均成功；84738a4f 停助手只执行已发两版；bf809a62 取消中间一版，三次均实收，45dd2721 取消，其余成功；ad2e3dec 执行三版时另撤 66a16276 的排队授权，未新增版本。上述终态均可查回，取消不推定已发请求免费。

62.1、62.3 单场摄影通过。原讨论 7026492f，用户在助手面板明示授权第二场摄影 54e01e0c74cd405b9646942db4ace128，收起、返回画布列表、刷新重进查原回复和排队进度。关闭原浏览器窗口后摄影实收 0，恢复 Worker，新开窗口前任务已成功，摄影实收 2、媒体 0、讨论 2。重开接管查原回复和同号候选，正式方案未改，任务和三项实收不增。仅签上述两条产品路径，方案助手本身无停止回复按钮且刷新不恢复临时提示，用户明确点击来源为 user，未证明模型自主提交。S01b、S02g 沿用原任务、会话、审批、设计查询，无新增生产入口、任务机制、公共模型、迁移或 OpenAPI，业务核对未读 Trace。
