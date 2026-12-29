# S11 审查修复复核

## Comments

从 0fe852737 建独立工作树，生产修复 58ddca59f、97698e6d0、bf36ad131，回归用例 32966aa20。复用原助手、Skill、工具、Deep Agents Harness、业务审批与 Worker。未增加工作流注册、自动生成、选片、删除或验收权限。原票的首次偏离记录继续保留。

### 复建

仅用合成材料。独立树无 .env，Node 24.22.1、Chrome、Python 3.12、ffmpeg、mysql:8.0.39。核实 127.0.0.1:33591 专属容器及各服务端口空闲，每次单独建立 jellyfish_check_ 前缀空库（sceneCharacter 使用 jellyfish_check_s05b_t29 前缀）。干净环境保留 HOME、PATH，逐项指定临时 JELLYFISH_BROWSER_OUTPUT、新库的 CANVAS_BROWSER_DATABASE_URL（mysql+aiomysql）、CANVAS_TEST_PYTHON 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。根目录逐项运行以下命令，浏览器通过真实页面及公开 API 操作，模型和媒体仅指向测试启动的回环提供方。

```sh
node front/tests/planAssistant.mysql.mjs
node front/tests/planAssistant.mysql.mjs --partial
node front/tests/planAssistant.mysql.mjs --full
node front/tests/planAssistant.mysql.mjs --open-goal
node front/tests/sceneCharacter.mysql.mjs --borrow-discussion
node front/tests/pairedDestination.mysql.mjs --switch
```

改动组按 [03](issues/03-selected-card.md) 的独立环境预建表，用 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON、PYTHONPATH 指向隔离库、同版解释器和本树 backend，另设独立输出目录。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_GROUPS_ONLY=1 \
  CANVAS_ASSISTANT_TEST_API_PORT=18991 CANVAS_ASSISTANT_TEST_WEB_PORT=14991 \
  node front/tests/canvasAssistant.browser.mjs
pnpm --dir front run typecheck
(cd backend && uv run pylint app)
(cd backend && uv run pytest -q tests/test_plan_borrow.py tests/test_canvas_assistant*api.py)
(cd backend && python -m pytest -q tests/test_chat_sessions_api.py tests/standard_workflows/test_entry.py)
git diff --check
```

### 首次偏离与复验

- 01。已有摄影第二场、第三场问答，再把第三场移出拍摄范围。首次重开找不到摄影场次控件。修复后恢复第二场，缺模型时 503 保留输入，没有写入新轮次。
- 05。前两次选卡分别受助手面板和编辑遮罩阻挡，改在打开面板前点交付镜头卡标题。首个选区请求实收缺“只讨论机位”。修正后核对快照 selection、一张卡、受控端实收问题与“建议贴近门框”。对调两窗先后，画布占用时方案返回 409，方案占用时画布原先错误返回 202。两端现按相同顺序加锁受理，提供方挂起期间交叉发送均返回 409，释放后两端接续，前述三轮合计五次模型实收，媒体零调用。历史加粗原先找不到 strong 节点，复用画布 Markdown 渲染后重开可见加粗建议，顺序及原任务结果不变。追加联验先纠正受控提供方遗漏 read_canvas 的问题，再复现只核对选区也携带全部方案问答。97698e6d0 按正式交付镜头的固定场次和明确接续指令过滤。两次独立发送实收分别为无方案问答、沿用第二场摄影问答且无第一场问答。
- 06。首次取消弹窗时 Escape 焦点不稳，聚焦弹窗链接后再按 Escape。首次历史定位误在已关闭的任务中心找卡片，改在实际“任务历史”表打开视频结果。试拍 A 与 B 同名，A 已生成待审补镜 670b358c-f5b7-4523-8a82-e1eb62c78f01。A 改名、切到 B 点另一卡，从任务历史定位回 6bf6af1398a5546494c504c088f137d4 的运行 69b4eae42b174aebbfc2cfefaa174abc 和原节点。打开 A 重读同一待审轮并同意，A 只新增目标镜头，B 文档、方案与会话未接收补镜。补镜本身是同步提案，任务定位使用 A 已有的视频任务。
- 11。借用“试拍雨声”并问“如何让前两场更紧凑”，首次实收带出未选的“护士回头”。修复后仅含本场诊室与所选文字，未选卡和第二场不再发出。非空选片沿用 [11](issues/11-reference-scope.md) 的独立核验。
- 13。否定和引用的三例首次全部误入只读。修复后与“只讨论”“不要执行，先列计划”等正例共六例通过。显式只读短语识别仍为规则匹配，未覆盖任意自然语言。
- 14。选第四场，输入“我想让前三场更紧张，怎么拍？”首次实收缺第一场。修复后仅发送前三场、已采用设计和两处缺项。独立重读仅第二场授权申请产生摄影候选，任务 59f952fc5c704d3387a4080348929a08 成功。超范围、双范围和否定范围返回 409，未新增模型请求。“前两场”复验系统消息仅含前两场。补测发现“前一场的机位如何衔接？”返回 200 并误取开篇。97698e6d0 上返回 409，请求数不变，第二场授权任务 d9b340b427a441f9b694ac47c0eeca00 成功。
- 15。未找到可从产品入口成对验证的真实已注册开放及未开放流程，保留 [15](issues/15-available-actions.md) 的未验结论，未添加测试专用注册。
- 17。首轮助手回归中 test_parallel_canvas_reads_share_remaining_context_and_keep_ordinary_results 第 386 行失败。固定窗口 17400、每卡 1700 字，第一轮两张、后续页全空，缺少单张页。用同环境分别导出 2c26ec4b2 和 0fe852737 重跑，前者通过，后者同样失败。首轮受控端实收对比仅系统提示新增 79 字专业协调提示。一度用 1600 字合成卡验证与余量有关，撤销样本调整。bf36ad131 保留专业查证、冲突取舍、重复停步和附件指引，精简文本，原窗口、样本与断言不变。专业协作浏览器首次补第三段时未发出上传请求，等待 30 秒超时。改为等待上传控件可用再选文件。重跑首轮 3689b538-1807-4360-8e7e-8a941eb5081f 与补证轮 1cb607ab-1764-4ee7-b124-ea96176d5da7，实收十次，专业分歧、依赖阻断、补证范围和重复停步均通过。
- 21。原票建卡后刷新再布局曾禁用超时，根因未定。恢复同样次序，两次独立空库复验均通过。最终关联轮 cc5ba600-a777-4d7b-8c32-5220de1ca6d3 获批两组、写入三卡一边、拒绝一项，修订 1 → 3。立即刷新重开后布局仅指定两卡，左卡右移 70，修订 4。窄屏排除名称后修订 5，正文已改，名称不变。再对 4f7f5a8a-7736-4f13-ac19-3b28ddd27d2e 同意正文、要求修订名称，受控提供方对修订返回 400。重开显示原提案批准一组、写入一张、一张执行失败。独立上下文重读 applied 与 failed，修订 6，正文生效、名称未变，视频调用零。失败在名称修订分支，未模拟数据库故障。

### 检查

在另一个同样隔离的专属空库设置 JELLYFISH_TEST_MYSQL_URL，S3_ENDPOINT_URL 指向本地未监听端口，独立存储前缀由项目测试入口分配。先执行迁移，再补跑需显式 MySQL 的变体。

```sh
cd backend
python -m tests.isolated_mysql migrate
python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant*api.py -k mysql
```

[17](issues/17-specialist-conflict.md) 使用独立空库及 18681、17681 端口重跑。工具结果和媒体用例在 backend 运行，原样本并行读取与专项委派另行核对。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_ATTACHMENT_ONLY=specialists node front/tests/canvasAssistantMedia.browser.mjs
(cd backend && python -m pytest -q tests/test_canvas_assistant_tool_results_api.py tests/test_canvas_assistant_media_api.py)
(cd backend && python -m pytest -q tests/test_canvas_assistant_tool_results_api.py tests/test_canvas_assistant_api.py -k 'parallel_canvas_reads or specialist')
```

442 项首次运行 428 通过、13 跳过、1 失败。上文保留并行读卡首败及修复，按影响范围复验。工具结果和媒体 27 项通过，单独选择并行回读和专业协作 25 项通过（含重叠用例）。全量 Pylint 三次均 10.00/10（后两次 uv run --no-sync pylint app）。前端类型、差异和文中相对链接检查通过。会话与标准流程 39 项通过。迁移至 aa1101000001 后，显式 MySQL 变体 13 项全部通过。独立 MySQL、浏览器、临时服务及本次输出目录均已清理。

### 交接范围

沿 [S01b 增量交接](../agent-observability-coverage/issues/18-change-handoff.md) 复核受理、Skill、工具、任务及决定回执。没有新模型入口、回调或后台工作流。业务由浏览器重开、受控端实收和独立上下文重读核实，未核 Trace、真实提供方质量、费用、真实多账号以及全量工作台视觉套件。命令中的凭据和存储目录由运行者在临时环境提供，不复用现有业务库或默认存储。

## 剩余票双线审查复验

对照 `6dc1c95e2..f0eab9462`，从后者独立建树。沿用规格的公开 API、真实浏览器与交错补验边界。每次浏览器命令使用独立的空 MySQL 8.4 回环库、临时文件与输出目录、项目隔离依赖及合成数据，Node 24、本机受控提供方。按本次修复逐项补证，原失败和未签收项保留。

### 标准与交互

- 22、23。首败是键盘切到逐卡时焦点仍停在开关。共享来源样本先因测试变量遮蔽导致保存 422，纠正后复现影响数少一。集中与逐卡统一计入本画布取消采用的来源，按卡号去重。排除首组、键盘进入逐卡、单组保持未勾选、返回集中仍未勾选。重新选择后可再排除天气，提交后独立重读为生效、拒绝、生效，回执 `confirmation:051331b499b95a8606a5abc160d92e64bdd97beec8d9d538`。两张卡解除同一来源并另改正文，实际影响为 4 张，依次排除后为 3、1。解析部分修订时同时绑定展示顺序和反馈，修订双组与三组用例复验通过。
- 08、22、23。[画布架构](../../docs/development/architecture/generation-canvas.md)已更新候选答复过期、首卡、集中和部分决定边界。共用引用片段解析，保留整稿和单段各自的替换规则。六个浏览器入口共用本机隔离库前置检查。
- 24。移除失去生产调用的敏感指令授权解析。通用审批用例直接构造有、无和不匹配的明确授权，助手产品敏感操作仍不得自动签发。
- 88。保留上轮英语资源缺六项的失败，已补齐。初跑前端常规套件受本机监听限制及视觉证据子进程失败影响，开放本机测试环境后整套通过。保留既有 Vite 嵌套 CSS 和动态导入提示。

### 规格和恢复

- 24、68。独立审批事务提交后，令布局写回事务在刷盘前中断。首败是删除画布返回 200，应为 409。现在删除与重置检查已签决定，快照按原发起人、有效请求、版本、布局摘要和组查回 waiting，领取时持锁重核。MySQL 同时提交两个领取请求，只有一个 claimed，回放仍为 false，执行回执和快照决定编号相同。SQLite 另验领取前停止后拒绝领取。各路径受控复核仅一次。这里是公开 API 并发，未模拟两个浏览器进程同时崩溃。
- 31。真实方案中同镜外部制作 p-door 与缺首帧 p-video 原先均显示本次不纳入。改为整镜约束与位置检查分开，保留手改、现存和冲突判定。复验前者可随新镜卡加入，后者受限。关闭后另一客户端重读方案与画布清单无变化，讨论实收仍为 2。
- 07、46。真实两次运行各出三图，首败找不到第一轮第二个结果。复验从输入区点名已完成历史结果，发送前重读运行记录，所选卡、运行、结果集、端口、结果序号、文件标识随带引号引用进入原消息和提供方，实收仅所选图的字节。引用不授权执行，服务端仍按文件核权。四个视频版本逐行核对当前输出与历史。另以同一文件、两轮各两个位置的合成数据自检四个独立引用，错轮、错位或错端口均非当前输出。该自检未通过实际 Worker 造出复用同一文件号的两轮结果。附件契约仅允许同一文件传一次，不能由此推断外发去重或签收同文件链。
- 77。首败是列表链接缺来源条件。助手按全部、内容卡、镜头结果分别传 `reviewSource=all|content|shot`，逐项 `review` 保留原顺序。选中两件后主动中断一件查询，整单不显示跳转，重核恢复原两件。真实撤权返回 404，无上次链接。单树文件管理仍拒绝清单。请在 S12b 58 同版联合树复跑相同入口，核对主体、筛选、文件号、顺序、撤权、取消和重放。接收方独立验权并决定本人确认与释放，未将助手侧筛选条件当作授权。原联合树证据不代签本次变更。

### 复建和交接

每个浏览器命令均按 07 的环境约定单独设置 `CANVAS_BROWSER_DATABASE_URL`、`CANVAS_TEST_PYTHON`、`JELLYFISH_BROWSER_OUTPUT` 和临时目录，数据库名以 `jellyfish_check_` 开头。MySQL 后端补验另设空库 `JELLYFISH_TEST_MYSQL_URL`。不加载业务配置。

```sh
node front/tests/assistantDecision.mysql.mjs --batch
node front/tests/assistantDecision.mysql.mjs --amendment
node front/tests/assistantResult.mysql.mjs
node front/tests/assistantSelection.mysql.mjs
node front/tests/planAssistant.mysql.mjs --mixed-preview
pnpm --dir front run test:unit
pnpm --dir front run typecheck
(cd backend && uv run pytest -q tests/test_automatic_approval.py tests/test_canvas_assistant_{layout,edit,structure,reset}_api.py)
(cd backend && uv run python -m tests.isolated_mysql migrate && uv run python -m tests.isolated_mysql pytest -q tests/test_canvas_assistant_layout_api.py tests/test_canvas_assistant_edit_api.py -k mysql)
(cd backend && uv run pylint app)
```

五条浏览器命令、前端常规套件和类型检查通过。后端本地回归 168 通过、2 项待 MySQL，后加 MySQL 布局双领取，与这两项在迁移至 aa1101000001 的隔离库合计 3 通过。Pylint 10.00/10。未重跑全套工作台视觉验收，既有 61 项未通过和 88 全部缺证仍保留。

S01b 可按原消息、审批编号、组、执行回执及实收复建。新增发送前运行重读，未增加模型调用入口，恢复不重发复核。业务判断不读 Trace。未改任务字段、TaskService、公共 Worker、公共审批、迁移或 OpenAPI。S02g 同版需复核现有运行读取与画布审批接续，未扩展公共编排。

## 二次审查复验

基于 `741cd3103` 重新建立独立工作树，沿用上节隔离方式及公开接口边界。保留前次验收结论，以下只补本次发现。

- 07、62。用真实运行查询返回前的网络延迟控制交错。首次在关窗重开后读到空正文。改为进入提交才清空同一份输入，预检中收起面板使原发送失效。重新打开后再放回查询响应，原正文和第一轮第二个结果均保留，可继续编辑。未验证整页刷新或换设备保留本机输入。
- 07。按 Unicode 码点计算去首尾空白后的正文、换行和完整带引号的结果标识。用含 emoji 的正文验证最终 16001 字符时明确提示正文上限，保留原输入，发送按钮禁用，受控端累计实收为零。改到 16000 后实际发送，原消息全文及结果身份一致，提供方实收对应图片字节。未截断引用。
- 24、68。首次在首份独立复核已到受控端、暂不返回时并发请求同组自动复核，第二请求返回 200 和 proposed。修复后在外发登记前持锁检查同申请、同组的已有调用，第二请求返回 409，第一请求正常签发，受控端只收到一次复核。转人工前重新取锁后再核实是否已有同版签发，防止迟到的失败覆盖原决定。复验重开及两个并发领取，只有一方取得执行权，终态沿用同一决定。原签发提交后写回中断的 MySQL 用例也通过。未独立强制命中失败审计恰在签发后、投影前落库的微小时序。
- 复建沿用上节命令中的 `assistantResult.mysql.mjs`、前端常规套件、类型检查、MySQL 迁移及复验、Pylint。各项通过，Pylint 10.00/10。在 backend 运行 `uv run pytest -q tests/test_canvas_assistant_{layout,edit,structure}_api.py -k 'automatic or layout or approval'`，28 项通过，4 项跳过后均在单独迁移至 aa1101000001 的 MySQL 库通过。现有任务、公共审批、计量机制、迁移和 OpenAPI 未变。S01b 可按原申请、组、提供方实收和执行决定编号核对，未以 Trace 判断。
