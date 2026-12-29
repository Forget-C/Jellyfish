# 08: 歧义与同名重建

**What to build:** 多个可能目标先问，答复前删除再同名重建也不改投，换页不改原目标。（S11 用户故事 6、10、15、114）

**Blocked by:** 07

**Status:** ready-for-agent

**规格对照**　B-02、A-05

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 多张同名卡都可能是「这张」时列出足以区分的选择，未答复前歧义项无写入，独立明确项可继续。
- [x] 答复前移除原卡并同名重建，原选择失效，不能按名称、镜号或当前选区改投。
- [x] 仅变更浏览位置时仍可回原目标，真实退出时说明原因并提供合法上级入口，不恢复退役关系。

## Comments

从 `e5bc901b2` 核对 07 的原卡身份、显式版本与 A-05 切页回程。沿用会话、原画布和问答回执。实现 `13806308d`，扩展验证 `5f32e0d4c`。合入 `7bdbd7b34` 和 `46942ec74`。按 B-02 由 Chrome 走公开画布、助手、实际工具、隔离 MySQL 与私有媒体目录。受控提供方按真实读卡结果调用 read_canvas、preview_canvas_changes 和 ask_canvas_question。未新增异步生成任务、公共任务字段、模型、迁移或 OpenAPI。S01b 可按画布、请求、候选卡号及问答事件复核。判定依据为业务重读、提供方实收和数据库，不读 Trace。

首败与修正

- 同名文本卡无摘要时原按钮只有相同标题、类型与序号。补充可对照 @ 列表的原卡号。
- 删除原卡再建同名卡后答复，原行为会继续外发，返回「已收到」和覆盖率提示。现锁定重读保存版，再核对当前草稿的原卡正文和引用，失效时结束原答复并说明重选入口。未保存草稿单纯移除且没有新卡时仍可追问剩余项，沿用原 API 回归。
- 新增独立光照预演后，最初误断言过期回复没有任何提案。隔离库 `1798529770` 尾号的请求 `292b92d8` 只保留 light 待审批。改为严格核对仅此一组、无天气提案、正文均未被改写。
- uv 未在 PATH。使用只读现有依赖的解释器，不同步共享环境。保留既有 Vite CSS 嵌套、动态导入和 Node 弃用提示。

复验用 Node 24、Chrome、本机 MySQL 8.0.39（33608），网页与服务端使用 48208 和 47208。每次新建空库 `jellyfish_check_s05b_t29s11i08_*`，清空业务环境，保留 HOME、PATH 和专用 CANVAS_TEST_PYTHON、回环 CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000、独立 JELLYFISH_BROWSER_OUTPUT。仅合成数据。

```sh
node front/tests/assistantChoice.mysql.mjs
pnpm --dir front run typecheck
git diff --check
cd backend
python -m pytest -q tests/test_canvas_assistant_api.py
python -m pylint app
```

最终结果。浏览器、类型、差异检查通过。API 文件 109 项通过，合入后以 `-k 'target_choice or discovers_cards'` 复验 17 项通过。Pylint 10.00/10。

- 回环库尾号 1798529830，画布 b2c0c86a 修订 3。相同天气卡 rain、fog 未答前可写目标为空。切页后经两次公开保存删除 rain 并重建 new-rain，回到原问题选择 rain，请求 ac5684a5 显示「所选卡片已移除」，提供方零追加请求，提案为空。关闭助手回到原画布，仅有 fog、new-rain，正文为晨雾、新卡私有正文。
- 同名另一画布 871219c6，仅 light 可预演且先得到柔和预演，三张卡未写入。换页再回原问题选 fog，请求 3f02e681 的目标为 fog、light。下一轮答复前手改 rain 正文，请求 8dd795ea 显示内容变化，提供方零追加请求，仅 light 待审批。业务和 MySQL 均为改写的夜雨、晨雾、明亮。
- 本次真实退出按卡片移除、原画布仍可进入核验。没有以此代签整张画布撤权、退役配对、跨窗口同时写入、同一 ID 同内容重新创建或布局矩阵。未还原退役关系。

[双线审查复验](../review-fixes.md#剩余票双线审查复验)　同步架构中的候选答复失效规则，保留原验收范围。
