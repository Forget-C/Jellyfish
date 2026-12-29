# 25: 批准后发生写入冲突

**What to build:** 手改后区分批准与实际生效，展示原值、现值和建议，未受影响组继续。（S11 用户故事 50、54、55、105）

**Blocked by:** 12, 21

**Status:** ready-for-agent

**规格对照**　D-06

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和实际助手路径办理。对照用户原话、所见版本、预演、决定、回执及另一获准会话的重读。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 分别在预演后、批准与执行之间手改同一内容，展示原值、现值、建议和冲突范围，旧建议不写新稿。
- [ ] 批准事实及未生效回执可查，重预演后重新决定，不能隔离影响时先说明范围。
- [x] 另一独立组仅移动、改名或改回等值且其他条件有效时可继续，重读结果只含有效变更。

## Comments

在 74bd631fc 核对 12 的异端手改与 21 的独立组审批，随后同步 75095590f。D-06 沿用第 03 票无 .env 的隔离树和建表步骤，Node 24、Chrome、回环 MySQL 8.0.39 每轮专用空库、临时文件目录、真实助手工具和本机受控模型。短编辑走实际 HTTP 执行，不涉及异步制作。S01b 可按画布、four-conflicts、决定和重预演请求串联，判定未用 Trace。未改公共任务、迁移、模型或接口。

- 批准已落库后用既有测试闸门暂停写入，另一浏览器上下文读到 approved 后手改第 4 卡。自由画布 27768d2d15fd40f8a1899e4481ec46cf 和分镜画布 5222e90ed2064b3c84b47f97f38cd75f 均只报第 4 卡冲突。浏览器核对原始构图 4、批准后手改、建议构图 4。同一决定可查 conflict，重预演后重开仍待定，新决定才实际生效。两次重读修订为 3、4。新增第 3 卡改名回归首跑即通过，正文更新且新名保留。未单测移动、先改后改回或多账号。
- 预演后手改，整批回执到达后再开面板，两画布均列三卡四组冲突，逐项核第 2 卡原始、手动、再次编辑与建议值，关联卡有范围提示。放弃后保留再次编辑值。首败保留，实时打开分镜面板等待「第 1 / 3 张」超时，诊断重跑遇 Vite 热更新，执行结果列三张待处理但面板列第 1 / 1 张。可能在首条冲突到达时已固定本轮范围，未证明后续两张能全部接续，保留原实时用例单独复验。未覆盖无法隔离影响时的完整说明。第一、二项仍部分。已有 CSS 嵌套、动态导入和 Node 弃用提示。
- 同第 03 票设置 CANVAS_ASSISTANT_MYSQL_URL、PYTHONPATH、CANVAS_BROWSER_PYTHON 和独立 JELLYFISH_BROWSER_OUTPUT。每条命令分别新建空库及输出目录。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_CONFLICT_RACE_ONLY=1 CANVAS_ASSISTANT_TEST_API_PORT=18926 CANVAS_ASSISTANT_TEST_WEB_PORT=14926 node front/tests/canvasAssistant.browser.mjs
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_CONFLICT_ONLY=reopen CANVAS_ASSISTANT_TEST_API_PORT=18925 CANVAS_ASSISTANT_TEST_WEB_PORT=14925 node front/tests/canvasAssistant.browser.mjs
# 原实时入口改用 CANVAS_ASSISTANT_CONFLICT_ONLY=1
pnpm --dir front run typecheck
git diff --check
```

### 同步第 26 票复核实时入口

13052a6ae 上按上文原 CANVAS_ASSISTANT_CONFLICT_ONLY=1 运行，API 18936、页面 14936、独立 MySQL 库尾号 5258。自由 61abb053 和分镜 45ec4a0d 均通过，原冲突面板在发起前已打开，四组冲突，再次手改后按原用例刷新，核对第 1 / 3 张和四种值，完成三张处理。两条审批决定。此前超时未复现，仍缺不刷新时逐条到达的稳定证据，未改变已展示范围或审批选择。保留上文未验项。
