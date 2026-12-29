# 85: 跨入口布局与返回

**What to build:** 40 组逐一操作非空差异、待办、任务成果和返回，复验滚动、撤权及窄侧触控中断。（S11 用户故事 111、112、113、114、115、116、117、120）

**Blocked by:** 33, 47, 58, 59, 61, 69

**Status:** ready-for-agent

**规格对照**　H-04、H-05、H-06、J-02、L-06

**验收边界**　真实浏览器经公开路径复用同版合成样本。按每组实际操作和返回结果记录，不能用强制点击、改长超时或接口调用消除页面失败。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 逐一覆盖 1920×1080、1440×900、1366×768、1024×768、1024×440、390×844、375×768、767×800、768×800、683×384，交叉雾蓝纯色与雾蓝微渐变、中文与英文，共 40 组。
- [ ] 每组从方案进配对画布，重开助手核对目标，展开非空差异，处理或暂缓实际待办，从任务定位成果或非空报告，返回原位置。逐步记录输入、长文、受限提示与提醒到达。
- [ ] 复验 1440×900 剧本滚动、390×844 撤权与领取、767×800 英文微渐变触控加入原画布及 768 宽键盘焦点。区分无请求、未受理和执行失败，保留实际首偏差。
- [ ] 代表性桌面与窄屏串联授权、接手、失败、重开。逐视口按规格核对附件菜单、低高度按钮、横屏退出、历史、长文件名和焦点，鼠标、键盘、模拟触控及真机分列，旧布局与截图不能抵扣。

## Comments

以 5a49654d6 上第 33 票方案交付差异、第 47 票成果选片、第 58、59 票任务定位、第 61 票输入与到达、第 69 票领取撤权的已证路径为前置。复用真实浏览器公开操作、独立业务重读和本机受控提供方的边界。未将前置的其他未证路径计入。Node 24.22.1、Chrome 无头、独立 mysql:8.0.39 容器 jf11-85 回环 33585，环境清空后逐轮独立空库、合成文件目录和浏览器输出，未用真实服务。保留 Vite CSS 嵌套、动态导入及 Node 弃用警告。

- 75 交接复现。容器首启未就绪 2002，空库复跑将 Enter 改回鼠标，实见「重置对话」拦截「取得编辑权」并超时。271d5db0b 在助手打开且宽度超过 800px 时给提示区保留可点击区域。按 75 的建库方式用 `CANVAS_ASSISTANT_PARAMETER_ONLY=partial-final CANVAS_ASSISTANT_TEST_API_PORT=18985 CANVAS_ASSISTANT_TEST_WEB_PORT=14985 node front/tests/canvasAssistant.browser.mjs` 通过，画布 73e5fe07，问题 e5f9e405，末次活跃消耗 120 秒。未强点、未改长超时。窄屏仍先关闭覆盖层。
- 85.3 历史中断分别在独立样本复跑。按 58 环境替换成 85 空库，`node front/tests/planShot.browser.mjs --delivery-layout=1440,900,mist,zh-CN --second-lane`，画布 29ad3893，剧本往返滚动 5→5。另跑 `node front/tests/planShot.browser.mjs --narrow-delivery --touch --delivery-layout=767,800,mist,en-US --second-lane`，画布 080aa382，模拟触控加入原画布有 add-shots 请求和成功回执，修订到 4。两例均准备 1、分析 1、媒体 0。原来未发请求的原因未定，不归为执行失败。`node front/tests/shotOriginals.browser.mjs --narrow`，390×844 画布 ba8100a8 两次原件成功，撤权后 POST 的文件身份与预期相同，403，恢复权限后原画布不变。独立样本不增加 40 格分母。
- 试跑首偏差依次为同名试拍和配对画布命中两个链接、输入容器和文本框同名、镜头详情遮罩未关造成鼠标超时或输入为空、摄影定位有两个同名按钮、异常退出后编辑权仍被前窗占有。改按画布身份、文本框角色和完整任务身份定位，先核对原镜头并关闭详情，正常返回释放编辑权。试跑同版 33b6cf03、任务 e988b4b7 共 40 格到达摄影定位。增加候选正文和返回原专业校验后，39385 端口一轮 Vite 构建取消并停在清理，终止本轮测试进程，单独换库和端口重启。

### 配对画布与任务返回

`node front/tests/planAssistant.mysql.mjs --assistant-layouts`，39485/38485，方案 df4b2e5a，画布 e0544ba2，摄影任务 539dd7d2。各格操作如下，任一步中断则以实际到达的最后一步单列。

- plan 在第二场摄影方向重开助手读“第一场也可沿用。”，选择第二场已交付镜头。
- paired 核对配对画布身份和详情“手持仰拍门楣”，关闭详情，打开画布助手读原回复。
- input 实际点入输入框并输入四十次长句，按 End 验全文。keyboard 另以 Tab、Shift+Tab 往返核实焦点。模拟触控组用 tap 激活控件，文本输入及选择框依然使用浏览器自动化，未模拟软键盘。
- deferred 返回拍摄准备核对第二场仍选中，展开设计差异，筛摄影，核对平视、手持仰拍门楣、固定低机位仰拍，在真实冲突中由保留画布切回暂缓。未提交变更，不算持久化审批决定。
- receipt 退出到任务中心，历史查看后聚焦原任务，核对方案名和任务号。located 在完整任务号对应的进度行读“中景从远端客观观察”并定位第一场摄影。returned 手动选回第二场核对原摄影方向，返回列表释放编辑权。未证完整自动还原滚动和选区。

| 视口、语言、主题 | 指针 | 逐步结果 |
| --- | --- | --- |
| 1440-900-zh-CN-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1440-900-zh-CN-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1440-900-en-US-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1440-900-en-US-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 767-800-zh-CN-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 767-800-zh-CN-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 767-800-en-US-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 767-800-en-US-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 768-800-zh-CN-solid | mouse | plan,paired,keyboard,input,deferred,receipt,located,returned |
| 768-800-zh-CN-mist | mouse | plan,paired,keyboard,input,deferred,receipt,located,returned |
| 768-800-en-US-solid | mouse | plan,paired,keyboard,input,deferred,receipt,located,returned |
| 768-800-en-US-mist | mouse | plan,paired,keyboard,input,deferred,receipt,located,returned |
| 390-844-zh-CN-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 390-844-zh-CN-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 390-844-en-US-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 390-844-en-US-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 1920-1080-zh-CN-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1920-1080-zh-CN-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1920-1080-en-US-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1920-1080-en-US-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1366-768-zh-CN-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1366-768-zh-CN-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1366-768-en-US-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1366-768-en-US-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-768-zh-CN-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-768-zh-CN-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-768-en-US-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-768-en-US-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-440-zh-CN-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-440-zh-CN-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-440-en-US-solid | mouse | plan,paired,input,deferred,receipt,located,returned |
| 1024-440-en-US-mist | mouse | plan,paired,input,deferred,receipt,located,returned |
| 375-768-zh-CN-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 375-768-zh-CN-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 375-768-en-US-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 375-768-en-US-mist | touch | plan,paired,input |
| 683-384-zh-CN-solid | touch | takeover,plan,paired,input,deferred,receipt,located,returned |
| 683-384-zh-CN-mist | touch | plan,paired,input,deferred,receipt,located,returned |
| 683-384-en-US-solid | touch | plan,paired,input,deferred,receipt,located,returned |
| 683-384-en-US-mist | touch | plan,paired,input,deferred,receipt,located,returned |

39 格到达原摄影方向。375×768 英文微渐变模拟触控组返回方案后点 Compare designs，5 秒内未出现 Filter by department，未到摄影筛选、暂缓、任务定位及原位置复核。未在该动作区间单独记录请求，不能归因服务端失败。后续 683×384 中文纯色接管后通过。首轮因该格失败，整轮最后独立重读断言未执行。复验在返回方案时另核编辑权就绪，收集对照请求状态，不改变超时。

85.1～85.4 尚不整体签收。未逐格复核受限提示、输入中后台通知或每种视口全部专题。附件菜单、低高度停止取消、横屏全屏退出、长文件名、授权接手失败闭环、完整焦点恢复和真机保留。S01b 沿用方案、配对画布、候选任务与原回执身份，不读 Trace。无新增任务入口、字段、模型、迁移或 OpenAPI。

### 同步集成后复验

e2aa22fd8 首次复跑方案 004750b0、画布 4aae6d20、任务 a254da8f，40 格均已返回，375 英文微渐变两次对照 GET 均为 200。末尾重读失败，实际 review_revision 5，预期 4。核对 backend/app/services/chapters/plan_direction.py，候选的可核对版本按当前方案计算，先前基线取自第二场采用之前。改为第二场采用之后取基线，仍逐项核对版本和候选正文，新增方案全量前后对比。

同命令新库方案 4c7b0d39、画布 f0456e02、任务 9b9c014d，方案修订 5。40 格各完成表中全路径，方案和画布对照各收到 40 次 200。结束时另一上下文重读任务、方案和画布文档均与基线相同，助手实收仍为 5，进程退出 0。鼠标 24、模拟触控 16，另核 768 宽四格键盘焦点。差异查看时先等正式编辑状态；375 的偶发首败仍无确定原因。以下按相同分母记录复验。

| 视口 | 中文纯色 | 中文微渐变 | 英文纯色 | 英文微渐变 |
| --- | --- | --- | --- | --- |
| 1440×900 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 767×800 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 768×800 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 390×844 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 1920×1080 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 1366×768 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 1024×768 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 1024×440 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 375×768 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |
| 683×384 | 全路径通过 | 全路径通过 | 全路径通过 | 全路径通过 |

### 补验独立专题

- 同步第 77、78、80 票后，用第 75 票的隔离环境分别执行 `CANVAS_ASSISTANT_PARAMETER_ONLY=partial-recover node front/tests/canvasAssistant.browser.mjs --handoff`，窄屏加 `--narrow`。两个窗口均采用相应尺寸。1440×900 画布 52dffd9e、操作 95c4ceb4，390×844 画布 fa74cd83、操作 25230357。创作问题待答时由第二窗取得编辑权再交回，窄屏先关闭遮罩助手，原窗重开，答一次，并发同答两次收到同一个 202 结果。批准两张卡，最后一次批准服务端成功后中断返回连接。重开后仅一份已写入两张回执，3 秒及构图正文、两组 applied 和修订只增加 2 均核实，再次重开无新增实收，活跃消耗 100 秒。鼠标与键盘，未模拟触控。这里验证响应丢失，未证执行失败后重做。
- 独立自由画布历史和附件另计。第 75 票隔离环境改用 18986/14986，在 tests 同目录临时复制 canvasAssistant.browser.mjs 及 canvasAssistantMatrix.mjs，将前者引用指向副本，后者两处 `['solid', 'dark']` 改为 `['solid', 'mist']`，两处附件基名 `'blue'` 改成 `'雨巷长文件名摄影方向'.repeat(5)`。依次运行 `CANVAS_ASSISTANT_PARAMETER_ONLY=history` 和 `matrix`，不改原套件。历史画布 a9cab686，40 格各查看原回执、长文、定位两张卡，助手请求保持 8→8，无聊天写入。附件 40 格各重新打开提问、键盘批准两张卡、查看回执、打开附件菜单、上传不支持的文本再上传两张图片、移除长文件名图片、发送后在流式首段停止，逐格重读 stopped 和两组 applied，全部通过。含 1024×440 低高度和 683×384 横屏，鼠标与键盘，不含全屏素材退出。
- 这些样本不抵扣主矩阵，也未覆盖所有交叉状态。未证逐格混合通知到达和受限提示、软键盘、真机、横屏素材全屏退出、低高度取消、费用核对和两组之间键盘批准防误触。保留复合条件未勾选。

### 工作台 100 项分列

Node 24.22.1、Chrome，清空业务环境、新 TMPDIR 和独立输出，复用只读 Python 依赖，沿用各用例自带合成样本与服务方式。执行 `PLAYWRIGHT_CHANNEL=chrome pnpm --dir front run test:workbench-ui`，首预检 uv 不在 PATH，补齐路径后通过。第 3 项首败后按 front/tests/browser-suites.json 的 workbench 名单以 `node front/tests/run-browser.mjs <用例>` 逐项独立串行，未修改超时、未跳过预检。运行期间同步过 76f314944，名单不变。此为分批复验，不计为同一提交一次全绿。

首次逐项收集 37 通过，63 未通过。页面加载或端口中断的 5 项单独复验，其中 2 项通过，最终 **39 通过，61 未通过**。保留首败，不以重跑扩大分母。角色相册或档案照停用占 33 项。未逐项与基线对跑，不推断均属历史失败，未修改无关样本和产品入口。第 85 票样式变更后 `pnpm --dir front run typecheck` 通过。其后新增浏览器脚本均经实际运行。

| 观察到的结果 | 项数 | 用例 |
| --- | ---: | --- |
| 通过 | 37 | chapter-semantic、chapter-source-summary、batch-comparison、generation-comparison、linked-comparison、list-comparison、resource-comparison、source-comparison、source-stale、chapter-canvas、chapter-independent、storyboard-draft、storyboard-predecessor、storyboard-chains、storyboard-continuity-consent、storyboard-range-continuity、storyboard-reading、storyboard-browse、storyboard-range、storyboard-shot-appearance、storyboard-production-groups、production-suggestions、storyboard-ambiguity、storyboard-sync、storyboard-retained-notes、storyboard-confirmation-planning、storyboard-suggestions、storyboard-formal、storyboard-mirror、storyboard-appearance、storyboard-appearance-description、storyboard-preset、storyboard-availability、chapter-object-reading、scene-canvas-legacy-routes、scene-canvas-workbench、workbench-ui |
| 409 角色相册已停用 | 26 | storyboard-appearance-update、storyboard-review-arrival、storyboard-update-location、storyboard-responsive、storyboard-evidence、storyboard-object-journey、storyboard-appearance-video、storyboard-delivery-scope、storyboard-unquoted、storyboard-single-identity、storyboard-split、storyboard-single-confirmation、storyboard-appearance-planning、storyboard-partial、storyboard-merge、storyboard-dissolve、storyboard-member-move、storyboard-reference-repair、storyboard-reference-batch、storyboard-link、storyboard-duplicate、storyboard-deletion、chapter-delivery-repair、chapter-object-description、chapter-pending-groups、chapter-cross-edits |
| 409 角色档案照已停写 | 7 | storyboard-object-layout、storyboard-gallery、storyboard-scope、scene-storyboard-media、storyboard-references、scene-storyboard、scene-storyboard-sources |
| 等待对象详情内选用操作超时 | 3 | storyboard-mixed-delivery、storyboard-independent、storyboard-reextract |
| 仅见信封，缺阿同 | 3 | storyboard-video-first-layout、storyboard-reference-switch、storyboard-visual-continuity |
| 403 跨项目图片 | 2 | storyboard-resource-create、chapter-object |
| 页面加载超时，复跑通过 | 2 | workbench-canvas-rename、workbench-canvas-deletion |
| 入口加载超时，单跑进入新建章节后未见原文标题 | 1 | chapter-list-editor |
| 等待“智能精简”超时 | 1 | chapter-simplification |
| 等待“原文一致性检查”超时 | 1 | chapter-source-repair |
| 比预期多两次 source-preview | 1 | source-adoption |
| 等待正在确认画布创建结果超时 | 1 | storyboard-appearance-delivery |
| 4815 端口占用，复跑等待“选用参考”超时 | 1 | storyboard-manual |
| 等待“绑定参考图”超时 | 1 | storyboard-member-reference |
| 等待“批量配置参考”超时 | 1 | storyboard-reference-scope |
| 断言 2 ≠ 5 | 1 | storyboard-identity |
| 等待 4/4 超时 | 1 | storyboard-impact |
| 后台任务 c 失败，未按期收到结果 | 1 | storyboard-organization |
| 等待小雨的项目参考超时 | 1 | chapter-delivery |
| 等待“雨中人的项目参考”超时 | 1 | chapter-delivery-progress |
| 等待甲七的项目参考超时 | 1 | chapter-identity |
| 位置 y 实为 230，预期 252 | 1 | chapter-reextract |
| 断言 9 ≠ 12 | 1 | chapter-object-filters |
| 断言 0 ≠ 325 | 1 | chapter-object-picker |
| 等待老李的项目参考超时 | 1 | chapter-candidates |
| 对象参考按钮定位不唯一 | 1 | chapter-candidate-protection |
| 页面加载超时，复跑等待对象提取超时 | 1 | chapter-object-batch |
