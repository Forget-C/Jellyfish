# S09b 审查修复与专项复验

基点 `9ac5f7dbd`，后端与接口截止 `c7a0ed1a4`，前端截止 `e000c1401`，补充断言截止 `d756c2320`。下列各轮是独立专项，只覆盖实际执行的行为。早期票的首败与未验项保留。

## 环境与验收方法

独立工作树，锁定安装，Python 3.12.7。浏览器专项从树根执行 `bash /private/tmp/s09bfix-run.sh <前端端口> <后端端口> front/tests/<脚本>.browser.mjs <选项>`，Node 25.9.0。通过临时 MySQL 8.0.39 容器、合成项目、独立目录、本地受控端和实际服务执行。下列库尾和短号只用于本轮定位。页面操作使用可见控件，另开获准会话经业务 API 对照正式数据。备选核定与填入、撤销、并发改稿及重放直接走公开业务接口。丢包在浏览器中阻断真实请求或响应，未捏造成功结果。每轮核对退出与目录占用后清理本人产物。未使用真实模型、用户数据或真实媒体制作，未观测用量和费用未知。

## 规范与工作台

- 清单原先运行 `node --test front/tests/browserManifest.test.mjs` 拒绝未登记的 deliveryScope。把 delivery-scope、plan-continuity-delivery 和 separate-targets 连同固定端口和超时纳入 chapter-source-foundation，6/6 通过。默认入口只运行默认分支，条件分支按下表单验。
- 原工作台比较中，集成 chapter-canvas 在第 205 行三次等待章节单元格超时，基线三次通过。65 要求从概览进入就返回概览。`e9edf63ad` 核实项目概览链接当前状态和 11 张画布，再显式进入章节，保留原单元格、改名等后续断言。4591/8591 使用 SQLite 跑 chapterCanvas 全程通过。
- chapter-shortcut 原第 67、98 行偶发超时。两轮通过后第三轮捕获无障碍名称 `loading 进入拍摄准备`。动画退出时宽度、透明度均为零的加载图标仍参与按钮名称。ScriptShooting 用同一标签提供可见文字和 aria-label。保留原测试，Node 24.22.1 默认 SQLite 运行 `node front/tests/run-browser.mjs chapter-shortcut --output <独立目录>` 通过，26.0 秒。未修改其他基线失败。
- 交付恢复失败后原组件卸载全部选择，新增断言首败为找不到原地重试提示。分离初次加载、提交失败及提交成功重读失败。修正测试自身代理 URL 和隐藏断言的父级匹配后，deliveryScope --restore，39747/39847，库尾 d25962e5b1，画布 ee926163。恢复镜头修订 4，阻断关联请求后原选卡仍在，再次确认保存修订 5，阻断随后 GET 时禁止写入，只重新读取即恢复，核对重建修订 7。观察准备任务 1，后续未增任务与受控请求。
- 五处交付明细统一用 deliveryItems，仍由各处筛选、去重、建立索引。字段读写共用具名镜头上下文。随恢复、配置和批量设计专项验证。

## 增量与并发

| 脚本和选项 | 端口与库尾 | 首败、修复与正式重读 |
|---|---|---|
| planShot --alternatives | 37530/38530，2884614f6c | 首交后核定备选正文，原核对返回空列表。合并主拍法和备选，按镜头、拍法、位置、用途、实际归属与时间范围核对。画布 cc32e183，位置 02af21a4 唯一目标 45e9f150，填入后修订 2，其他卡逐张一致，历史为空。配置采用相同位置核对，本轮未单改备选配置或替换备选已有正文。 |
| planContinuityDelivery --batch | 37135/38135，d221e8d133，复验 c3ecc98f78 | 双镜配套修订 4 原来缺少撤销号。按实际写入字段留逆向记录，配套一起恢复，独立项按当前值保护。首轮 8ce2d367 修订 6 撤销。复验 6b30facd 新增无关备注使旧提交 409，重核保留勾选、手写取舍与配套。意图操作 c1bbbf64 修订 4，配套 6e13a505 修订 5，拒绝半套。另一会话后改第三镜，撤销修订 7 恢复 4a4dedec 和 4e97fd6b，原画布卡片与人工编辑保留，方案镜头不变。 |
| planShot --update-config | 37536/38536，4d3366cbfd | 原请求无操作号。配置、设计、动态文字和两种正文请求增加可选操作号，沿用原主体与事务保存，按方案及操作查询。真实 POST 生效后阻断响应。画布 e00bdbf0，原操作 7e2d50e1 修订 3，再编辑修订 4。退出再打开核实修订 3，重放原请求仍返回原结果，改卡复用操作号与新号旧版本均拒绝，人工 4 不变。后续更新 6、解除归属 7，文件使用 3 处。 |
| planShot --stale-preview | 37557/38557，0df11956a0 | 原 409 清空所有勾选，确认选中正文按钮消失。保留双修订拦截，重读后按实际依赖筛选。画布 42f9a2d3，正文、参数、局部例外、换图为修订 7 至 10，受影响候选重选，独立选择保留。仅加备注后原决定仍选中。两份采用和一份保留修订 13，回执到达前另一设备写入 14。按原号查询与重放均返回 13，保留 14、文件使用和移卡位置。修正测试原地排序回执数组引发的顺序偏差。 |
| deliveryScope --dynamic | 39741/39841，7299c820dc | 画布 f3c16121，动态要求按原号重放，另号过期和越界仍拒绝。最终修订 7，四镜范围，实际展开、原件使用、方案及历史符合预期。此轮未测撤销，后续复验见下。 |
| planContinuityDelivery --takeover | 37156/38156，c3c18fc894 和 4425355cf9 | 56 曾在关闭两个弹窗后独立重读 500。保留同时提前关窗路径，两轮画布 a74b8c02、efc378fa 独立读取均通过，旧方案提交 409，最终操作 0e72e0e8 修订 3、dd160386 修订 4。两轮后端日志未见 Cancelled during execution 或 500，未能复现原偶发问题，未改数据库取消逻辑。 |

各轮准备期间受控分析 1 次，备选、配置、配套和接管观测准备任务 1，跨设备正文样本 2。交付、核实和撤销期间按脚本逐项对比任务与受控请求，未观察到新增模型或媒体请求。未另测跨租户、异账号失权、原件永久删除或所有组合变体。未提供操作号的旧调用仍依修订检查。本轮撤销覆盖镜头设计及配套，动态文字见后续复验。未扩展至首交或拆合。

## 检查

- 从本树隔离 FastAPI TestClient 导出接口，新增增量回执查询、五个请求操作号及联合响应，更新撤销描述。执行 `pnpm --dir front run openapi:gen`，清理无关尾空行。
- `pnpm --dir front run typecheck`、变更组件与明细函数 ESLint、清单测试 6 项、`git diff --check` 通过。
- backend 下 `uv run --frozen pytest -q tests/test_generation_canvas_api.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_video.py tests/test_generation_canvas_reference_save.py tests/test_generation_canvas_saved_media.py -k 'not mysql'` 198 通过，9 排除。`uv run pylint app` 10.00。保留既有 CSS 嵌套、Vite 动态导入和 Node 弃用提示。本记录不代替集成全量验收。

## 动态共同要求撤销复验

基点 `d20f60c0b`，修复 `702de0afa`。执行 `bash /private/tmp/s09bfix2-run.sh 39741 39841 front/tests/deliveryScope.browser.mjs --dynamic`，沿用上文隔离环境。原分支首次采用后修订 3 缺撤销号，库尾 16ad6d6478。改为只登记实际改变的镜头、角色、局部值、共同值和使用该要求的正文摘要，撤销逐镜复编核对。库尾 4b5214cdd1 已恢复三镜、保护一镜，完整稿断言因新建备注缺服务端补齐的 type_version 失败。补齐样本字段并保留完整稿断言。

最终库尾 3b520d5391，章 007ceb64，方案 aa292296，画布 9b83d95c。页面确认单镜后走公开撤销接口，修订 4 解除 b45bac47 局部覆盖，独立会话核实整张画布回到原样，两张卡均展开冷白光。再次按范围确认，四镜共同应用为修订 9。另一会话写入首镜手写蓝光及独立备注至修订 10。撤销修订 11 恢复 6ad781fe、9e1bf69d、b45bac47 原暖黄光并明确跳过手改 04d46a09。独立重读整稿、两张生成卡实际展开、原方案、历史和文件使用均符合预期。准备分析一次、媒体零次，交付及撤销未增任务和受控请求。未实测撤销中变更模型限制或撤权。各轮容器已退出并清理测试目录。

`node --check front/tests/deliveryScope.browser.mjs`、`git diff --check` 通过。backend 运行 `uv run --frozen pytest -q tests/test_generation_canvas_saved_media.py tests/test_generation_canvas_shot_productions.py -k 'not mysql'`，31 通过、2 排除。 后端 `uv run pylint app` 10.00。

## 回执明细复用复验

基点 `feb009ca0`。复核发现 DynamicReview 和 structureGroups 仍内联旧单镜回执的回退规则。检索 front/src 同时发现 useDeliveryRequest 和 ShootingPlanList 的同义逻辑。四处复用 deliveryItems，列表仍先排除空批次，索引与筛选留在各调用处。复查仅 deliveryItems.ts 保留该回退表达式。纯重构未发现新的行为首败。

`pnpm --dir front run typecheck`、上述四处和 deliveryItems.ts 的 ESLint 及 `git diff --check` 均通过。沿用隔离合成环境，执行 `bash /private/tmp/s09bfix3-run.sh 39741 39841 front/tests/deliveryScope.browser.mjs --dynamic`，库尾 6df4bad435，画布 14b71c86 修订 11 恢复三镜并保护手改 c5b45a04。执行 `bash /private/tmp/s09bfix3-run.sh 37445 38445 front/tests/planContinuityDelivery.browser.mjs --structure`，库尾 e19a2e0c56，画布 cb50049e，操作 7cd5491c 整组新增修订 5。两轮独立重读均通过，准备各分析一次，交付未增任务和受控请求，目录已清理。未另跑回执丢失及删除弹窗专项。
