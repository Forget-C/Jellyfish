# 71: 发送未知与迟报结算

**What to build:** 区分未发、未知和迟报，优先查原请求，仅确证未发才释放，真实迟报只结算一次。（S11 用户故事 65、67、96、106）

**Blocked by:** 43

**Status:** ready-for-agent

**规格对照**　J-04

**验收边界**　经原公开入口、隔离 MySQL 与文件存储，使用独立窗口或获准会话控制操作顺序。后台走实际 Worker，逐次核对决定、调用、实收及重读，串行不能代签并发。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 分别在预占未发、可能已发和明确已发后断开连接，重连先查原请求、受理及持久回执。
- [ ] 仅确证未发才释放相应占用并按策略补做。未知保留成本风险，不自动重发，另做一次须新授权。
- [ ] 经原执行路径接收断连后的实际迟报和重复通知，只结算一次。旧副本结算与在线迟报分列，无法复现保留缺证。

## Comments

从 0628fc8d8 核对 43 同号受理、原轮查回、独立授权与实收。7fe4c31c8 加入 J-04 回归，e54ff8097 已同步 64。沿用画布原轮受理、会话快照和操作计量。S01b、S02g 无新增入口、任务读写、公共模型、迁移或 OpenAPI，无 Worker 或生产代码变更，不读取 Trace。

复验沿用 03 票的合成数据、独立 Chrome、媒体目录、TMPDIR、JELLYFISH_BROWSER_OUTPUT、CANVAS_BROWSER_PYTHON、本树 backend 的 PYTHONPATH、PLAYWRIGHT_CHANNEL=chrome。MySQL 8.0.39 回环 33671，每次独立空库 jellyfish_check_s10b74_s11i71_ 加时间和进程号，CANVAS_ASSISTANT_MYSQL_URL 指向该库，CANVAS_ASSISTANT_TEST_API_PORT 和 CANVAS_ASSISTANT_TEST_WEB_PORT 分配 18471～18473 与 19471～19473。分别设置 CANVAS_ASSISTANT_DISPATCH_ONLY 为下列值运行 `node front/tests/canvasAssistant.browser.mjs`。助手主答由原 HTTP 会话执行，后台制作另以真实 Worker 验证。保留 Vite 嵌套 CSS、动态导入和 Node 弃用提示。

- unsent 首轮 798f8251 仍在流式等待，试验未制造本地构建失败。改用非 ASCII 合成请求头，实际传输层完成预占后本地构建失败。201deb07 受控实收 0，MySQL 状态 unsent，操作层请求、输入输出预占全为 0，结算为空。同号重放仅查回。未在预占提交与本地构建间精确断线，未验证修正配置后补做。
- sent 54d07280 在已回响应头后重开并切断，报连接中断，实收 1。MySQL 结算请求 1，保留输入 13146、输出 65536，未确认用量。unknown 58dca90a 在实收后未回响应头时重开并断连，提示重复计费并要求核实。实收 1，结算为空，仍预占请求 1、输入 13148、输出 65536。两例无授权换号均 409，同号重放未新增实收。
- 后台独立复验用 JELLYFISH_TEST_MYSQL_URL 指向新空库，backend 下分别运行 `python -m pytest -qs 'tests/agent_validation/test_mysql_canvas_cancel.py::test_cancel_middle_version[False]'` 和 True 变体，各 1 过。两次各推理 2、制作 3，第二版实收后取消。非流式任务 89524725 原路径收到 late，结算一次请求、输入 20、输出 5，三版合计 3、60、15，无剩余预占。流式任务 7532cd27 取消后仍 reserved，合计结算 2、预占 1。原轮重放未新增实收，取消结果不含迟报正文。未将旧副本结算计入在线证据。
- late 首轮 0e82651e 和 unknown 授权扩展首轮 a15d02c8 画布均因答复附有“未能读取本轮画布上下文”提示，整串相等断言失败。合入后按提供方正文首行与业务回执分别核对。late 21b03bff 页面断开再连后放行原请求，流中重复 [DONE]，重放仍只有一次实收和一份成功结算，请求 1、输入 31、输出 7，无剩余预占。unknown bd0b4093 缺少或错误的风险许可均 409，按原调用号明确许可一次 202，换号复用许可 409，同号查回。实收共 2，新结算 1、31、7，原未知占用仍保留。未测真实账单。
- `pnpm --dir front run typecheck`、`git diff --check codex-s11-remaining` 通过。只跑定向旅程，未跑整套工作台。71.1～2 保留上述未发精确断线与补做缺口。71.3 未能在提供方连接已断且记为 unknown 后经原路径重复送达真实结算通知，页面重连、重复结束标记和取消后迟报分列，不代签。因此保持原勾选。
