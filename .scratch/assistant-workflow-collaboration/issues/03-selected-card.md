# 03: 选卡到修改生效

**What to build:** 复验「把这张卡的推近放慢」，对照实际读卡、预演、逐卡差异、批准和原卡重读。（S11 用户故事 41、50、117）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**跨阶段前置**　S10b 是 S11 唯一直接前置。已有单项可先核对，完整跨步骤验收须接收实际交付制作成果。

**规格对照**　D-01

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 分别在自由和分镜画布保留同名卡，选中含「已保存正文」的目标发出「把这张卡的推近放慢」，核对实际读取和预演范围。
- [x] 重开后能逐卡展开原文及「缓慢推近」建议，批准前另一个获准会话重读仍为原值。
- [x] 批准后仅该卡写入一次，决定、写入回执及重读一致，视频请求为零。按旧 8000 毫秒超时的初态定位首次偏差，不依赖旧控件名称。

## Comments

### D-01 单项复验

基线 2c26ec4b2，实际助手及工具未改。[旧首败与复验](../../agent-execution-canvas-assistant/evidence/80.md)中，预演已发布但引用整张画布，旧「修改建议」定位 8000 毫秒超时。本次保留 8000 毫秒，从选卡、受理、实收、预演和发布依次核对，当前逐卡入口未复现越界或超时。空库初次建表超过服务就绪检查，先在新隔离库预建表。补入对端同名断言后，原脚本在首轮请求前读到未设置的对端标题。改为两张画布先各保存两张「窗边特写」模型卡，再按顺序分别点击 target 发送原句。

- 自由轮次 26b96b5f-4748-4289-9bfa-5987ed168b87，版本 2 → 3。分镜轮次 cbc70861-2856-4a75-9702-9636d8673e16，版本 1 → 2。
- 各受理 202，受控端各实收三次，read_canvas 仅 target，preview_canvas_changes 无问题，发布、快照和预演同为一组一处修改。刷新重开，展开「查看差异」见「已保存正文」和「缓慢推近」。独立浏览器上下文按相同获准身份重读两份文档和版本均未变。
- 各一次同意 POST 200，人工决定第 1 组 applied，界面已写入一张。回执画布和版本与重读相符，目标正文已变，其余卡及对端整份文档和版本不变，无追加推理或视频请求。

复建用无 .env 的独立树、Node 24.22.1、Chrome、回环 MySQL 8.0.39 临时空库和独立文件目录。仅向干净环境传 HOME、PATH、指向本树 backend 的 PYTHONPATH、同版依赖的 CANVAS_BROWSER_PYTHON、指向独立 jellyfish_check_ 前缀库的 CANVAS_ASSISTANT_MYSQL_URL。可先在 backend 用 tests.generation_canvas_browser_server 的 engine.begin() 与 connection.run_sync(Base.metadata.create_all) 预建表。随后在根目录运行：

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_SINGLE_ONLY=saved \
  CANVAS_ASSISTANT_TEST_API_PORT=18903 CANVAS_ASSISTANT_TEST_WEB_PORT=14903 \
  JELLYFISH_BROWSER_OUTPUT="$(mktemp -d)" node front/tests/canvasAssistant.browser.mjs
```

S01b 可沿选卡、读卡、预演、人工决定、写入与重读核对公共观测。本次未查 Trace，未验证多账号、真实模型质量、计费或 S10b 交付旅程。该短操作未触发异步制作。
