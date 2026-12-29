# 07: 点名、选区和具体版本

**What to build:** 显式引用优先，跨配对入口定位拍法、片段和结果项，保留原选区。（S11 用户故事 10、12、14）

**Blocked by:** 03, 05

**Status:** ready-for-agent

**规格对照**　B-01、A-05

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 选中另一同名卡后明确点名目标，核对读卡、发送资料、预演和高亮都指向点名对象，原选区可恢复。
- [x] 用 @ 指定某场、拍法、镜头、片段和一轮三版中的单个结果，送达内容能对应实际版本及文件。
- [x] 发送后改名、切换选区或页面，再从原任务返回，实际操作对象与发起时一致。

## Comments

基线 `6dc1c95e2`。03 的跨入口历史和 05 的首交配对可用，使用 `planAssistant.mysql.mjs --full --references` 重建方案、真实摄影候选、两场两镜首交和返回。范围为 B-01、A-05 的真实 Chrome、公开 API、实际 Worker、助手、Skill 和工具、本机受控提供方实收、隔离 MySQL 与临时媒体目录。仅合成资料，不读 Trace 做业务判定。

点名引用用现有 selection 契约发送，未点名时仍用 auto。镜头、制作卡、位置与交付场次按保存的业务身份对应，未绑定实际制作卡的位置不产生可编辑目标。结果只列出当前已验证且可用的图片和视频，用结果集、端口、位置、卡号和文件号固定选择，刷新失效须移除重选。按现有附件权限送出具体文件，不增加专项审看授权。S01b 可按会话、请求、卡号、结果集、文件号和 read_canvas / preview_canvas_changes 回执关联。没有新增任务、公共模型、迁移、OpenAPI 或任务调度变更。

首败及未通过记录

- 初始 @ 列表找不到带身份的「镜头 2」，随后「第 2 场」「结果 2」「备选拍法 1 · 片段 1」分别超时。显式范围改变后，原普通续聊断言期待未要求借用的历史，已将两种路径分开。首交镜头断言误读 storyboard 和 delivery，改由实际 fixed_source.shot_basis 核对。一次流式回复文字早于完成回执，改为轮询公开会话快照。类型检查初次无法缩窄可选卡类型，按项目现有类型守卫修正。
- 初次复制依赖的相对链接失效，改用隔离副本引用只读依赖。一次测试端口冲突，改用 48107/47107 与 48207/47207。Vite 报既有 CSS 嵌套和第三方动态导入警告。

复验使用 Node 24、Chrome、ffmpeg、MySQL 8.0.39。每次新建回环空库 `jellyfish_check_s05b_t29s11i07_*`，设置 `CANVAS_BROWSER_DATABASE_URL`、独立 `JELLYFISH_BROWSER_OUTPUT`、`CANVAS_BROWSER_MYSQL_STARTUP_MS=90000` 与 `CANVAS_TEST_PYTHON`。在不加载业务配置的独立树运行。

```sh
node front/tests/planAssistant.mysql.mjs --full --references
node front/tests/assistantResult.mysql.mjs
node front/tests/pairedDestination.mysql.mjs --switch
pnpm --dir front run typecheck
git diff --check
```

同名「天气」卡仅送达 note-target 的「山间雨夜」，提供方未见另一卡私有正文。预演含「雨过天晴」，查看影响范围只高亮目标，原卡保持选中。改名切页复验从任务历史回到原画布 `aa5c3007b9e95cb2a70dab0678e1edf9` 的运行 `3e17191adee545c9894d3407dd381f88`，重开确认原提案 `3480af23-1a3f-47a4-9d4f-67b9d5e35fb5` 并写回，另一画布未被改动。

合入 31 后共用脚本通过，保留只读预览断言。选镜一后 @ 镜二的工具实收及独立会话回读只命中第二镜头；@ 第二场按该场实际交付的卡号提交并收到回复。独立试拍选择备选拍法第一片段只读 night-clip 正文，点名整套拍法同时读到 night-end，均未读原拍法 day-clip 正文。自由画布真实生成三张图，助手只登记第二张，提供方唯一图片与第二张下载文件逐字节相同。上述三条浏览器命令、前端类型与差异检查通过。未单独验历史结果、失效并发、视频文件、同一配对连续完成全部动作或全量工作台布局矩阵。

[双线审查复验](../review-fixes.md#剩余票双线审查复验)　已完成历史结果可按具体运行和位置引用，发送前重读，提供方实收第二张原图。
