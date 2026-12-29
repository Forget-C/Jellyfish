# 84: 两类独立画布连续试拍

**What to build:** 章节试拍走补镜、制作、验收和重开，自由画布另验附件、逐卡批准与停止。（S11 用户故事 4、5、7、91、92、95、117、120）

**Blocked by:** 06, 49, 63, 66

**Status:** ready-for-agent

**规格对照**　L-05

**验收边界**　沿用 S10a 两类独立画布。同版真实浏览器经公开 API、隔离 MySQL、存储、实际 Worker 与助手运行。事前固定动作清单、终点及禁止行为，逐步独立重读。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 对照 S10a 独立试拍，在同名 A 取消一次再留在 A 补镜，经实际制作、验收、重开查回，B 和新方案未受影响。
- [x] 在全局自由画布独立重验附件选择、移除、逐卡差异、批准及停止，核对源文件、目标和实收，离开后仍可查结果。
- [x] 两条路径分别记录首个偏差和同条件复验，保留旧「修改建议」与「添加参考素材」超时记录，不把独立结果代签正式配对。

## Comments

### L-05 独立试拍和全局自由画布

以 90d559746 核对 06 的同名隔离、49 的单项验收、63 的发起前停止、66 的已生效修改。沿用 [S02e.6 80](../../agent-execution-canvas-assistant/evidence/80.md) 中旧「修改建议」8000 毫秒超时、选区过宽和展示变化，以及 [15](../../agent-execution-canvas-assistant/evidence/15.md) 的「添加参考素材」8000 毫秒超时记录。按现行逐卡审核和「添加素材或引用」操作。只签独立路径。

真实 Chrome、Node 24.22.1、ffmpeg、MySQL 8.0.39 临时实例 jf11-84 仅回环 33684，每轮独立空库 jellyfish_check_s10b74_s11i84_ 加时间戳与进程号。清空环境后指定 HOME、PATH、独立 TMPDIR、JELLYFISH_BROWSER_OUTPUT。合成资料、临时私有媒体目录和本机受控提供方。章节使用 CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000、CANVAS_BROWSER_DATABASE_URL，端口 37584、38584。自由画布指定 CANVAS_BROWSER_PYTHON、PYTHONPATH 指向本树 backend、CANVAS_ASSISTANT_MYSQL_URL、PLAYWRIGHT_CHANNEL=chrome，API 与网页分别指定 CANVAS_ASSISTANT_TEST_API_PORT=18484、CANVAS_ASSISTANT_TEST_WEB_PORT=19484。

```sh
node front/tests/pairedDestination.mysql.mjs --trial-check
CANVAS_ASSISTANT_CARD_REVIEW_ONLY=trial node front/tests/canvasAssistant.browser.mjs
```

- 章节首轮 1326a40a 原先用同色片，蓝色实收 253、预期 254。改用红色新片区别蓝色旧片，次轮红色实收 252、预期 253。允许压缩误差，各色通道偏差不超过 5，另按产物、运行号核验。
- 末轮库尾 9850_93730。A 31a5807e 保留蓝片选片 f9dd509f，取消零提交，选当前画布后助手 1a71e74b 实收四次，读画布、shot-staging、结构预演，人工批准新增 1b971ba8。另建方案后重开 A 核对原视口、文档、历史。经公开 API 将新增远景原文连到新制作卡和验收卡，实收雨夜与远景各一次，新增运行 49b0da14、文件 a370b463，红片单验一次，报告 828dcc08 对应任务 837ac75a。重开查回报告、两次运行及原会话。B 7b9af266 和新交付 d7fd33ce 的方案、画布、空运行与会话未变。库中一次分析、两次视频、一次验收全部成功。未判断真实视觉质量。
- 自由画布首轮 c3fc4cfb 等停止回执 8000 毫秒超时，服务端已返回 200，原脚本误将 project_id 查询串用于路径尾匹配。改查 pathname。库中原轮 00449c43 已停止，保留 context，无后续提案，六卡审批已生效。
- 库尾 9901_95437。全局自由画布 0318c9b0 上传两张后从文件库逐一选择，移除红图 42359470，发送前无轮次与实收。38f940da 仅收蓝图 af36445e，按字节核图。切换工具模型后 18e23ba2 读卡与预演，逐卡确认，公开快照核六组空白到新文字的差异。前五次无写入，末次一批批准到修订 6，核对六个卡号和正文。新轮 74529264 读卡后在模型准备预演时停止，迟回无新提案。离开再进原画布仍见停止，重读原审批、画布和两份源文件一致，分镜对话为空。助手实收共六次，MySQL 六组 applied、原轮 stopped 仅有 context，任务与助手制作记录为零。此路启动隔离 Worker，无需取消独立任务，未核真实费用。
- 两路退出 0。修正自由画布专项末尾沿用旧脚本的双画布通过日志。两份脚本 node --check、git diff --check 通过。既有 Vite CSS 嵌套、动态导入和 Node 弃用提示保留。S01b 按上述画布、请求、审批、文件、任务和报告联查，不读 Trace。未新增任务入口、公共模型、迁移或 OpenAPI 变化。不代签正式配对与完整矩阵。
