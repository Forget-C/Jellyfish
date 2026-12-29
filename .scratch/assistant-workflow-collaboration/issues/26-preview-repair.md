# 26: 需要取舍的预演修正

**What to build:** 一组有效、另一组建议 2.5 秒，保留有效组，不能取整或借重试重置修正次数。（S11 用户故事 38、42、47、97）

**Blocked by:** 20, 21

**Status:** ready-for-agent

**规格对照**　J-06

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和实际助手路径办理。对照用户原话、所见版本、预演、决定、回执及另一获准会话的重读。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 一组合法、另一组为 2.5 秒时，保留可用组并让用户取舍，不能自动取整。对照等值整数表达可无损处理。
- [ ] 同一问题首次预演后最多两次自动修正，改名、重组和重试不重置，最后一次合法响应仍受核验。
- [ ] 分别记录需要判断、系统失败与无进展，确认回答时长问题不会批准编辑，停止后能找回待决定内容。

## Comments

以 13052a6ae 核对第 20 票的创作问题与批准分离、第 21 票的独立逐组决定。J-06 沿用第 03 票隔离环境、干净环境变量、预建表步骤，每轮空 MySQL 8.0.39 库及独立输出、媒体目录。预建表导入前同时设置 CANVAS_BROWSER_DATABASE 为该轮输出目录下的 browser.sqlite，供测试时钟定位 elapsed，实际数据库为回环 MySQL 33526。首跑 retry 和 repeat 缺此路径，建表阶段 KeyError，补齐后重跑。Node 24.22.1、Chrome，受控端实收助手工具请求，测试时钟模拟等待和耗时。既有 Vite 嵌套 CSS、动态导入和 Node 弃用提示。仅增加浏览器验证，无生产、公共任务、迁移或接口变更。S01b 可按画布、parameter-choice、问题、预演工具调用和审批决定串联，业务核对不读取 Trace。

```sh
# 各模式独立建库执行，mode 依次为 partial、partial-final、partial-expire、partial-repeat、partial-retry
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_PARAMETER_ONLY="$mode" \
  CANVAS_ASSISTANT_TEST_API_PORT=18936 CANVAS_ASSISTANT_TEST_WEB_PORT=14936 \
  node front/tests/canvasAssistant.browser.mjs
node --check front/tests/canvasAssistant.browser.mjs
git diff --check
```

- 26.1 通过。partial 自由 c2242ad9 选择 3 秒，分镜 c3cd4d02 暂缓。2.5 秒仅为设计，重开问答保留独立构图，答后版本不变。人工逐卡决定后均改为确认右侧构图，时长分别为 3、8，重开核对 applied，库尾号 5346 共三条决定。新增 partial-final 首跑通过，be3f3de0 在 2.5、改名 3.5 后最后一次 3.0 规范为 3，无待修正问题，另一浏览器上下文仍见 8 秒、构图初稿及待定两组。批准后两组生效，库尾号 5316 两条决定。
- 26.3 需要判断、无进展和系统失败分开。partial-repeat a9171b8b 原样重试 2.5 时第二次即 unchanged，余量归零。partial-expire 3dc39c64 等待 600 秒不消耗活跃预算，续答后 300 秒报 ASSISTANT_MODEL_TIMEOUT。两轮另一浏览器上下文均见相同待定构图、8 秒、构图初稿，库尾号 5380、5311 均零决定。已验自动停止后重读，未单验用户主动点停止。
- 26.2 通过。partial-retry d22bff92 首次两组，续答只带时长另组改名重试，2.5、3.5、4.5、5 对应已用/剩余 1/2、2/1、3/0、3/0，共用一个问题范围，最后为 limit_reached，库尾号 5348 零决定。新增关联重试后 f81eec52 同样通过，linked-choice 以相同原话和范围另提 3 秒，操作仍为 b28e03fd，问题范围相同且 3/0，画布版本不变。末次合法响应见 partial-final。未延伸到接管后更换依据或其他入口。
