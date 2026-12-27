# 01: 正式剧本进入准备

**What to build:** 从章节「画布」浏览已采用的剧本、参与者与原稿限制，缺少确认时定位补齐，浏览不建草稿。（S08 用户故事 1、6、13、14、16、18）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开 API、隔离后端与数据库核对，普通读写不调用模型。S07 是唯一跨阶段直接前置，本票无 S08 内部前置。F15-B、F119～F125、Q48-F。接续 S07 第 53、54、57 票的实际剧本与拍摄资格。

- [x] 从章节「画布」的「新建拍摄方案」进入拍摄准备，展示实际采用的正式剧本、场次、场内动作、对白、参与者、原稿保留的拍摄要求和连续性。无需重走原文划分。
- [x] 分别以无正式剧本、尚未确认身份、分析失败和已明确确认的空清单进入。前三者指出缺项和补齐入口，最后一种允许空镜准备。正式专业设计和纯文字自动分镜均受同一资格限制。
- [x] 可返回章节修改剧情、拆合或换序，准备区不提供另一套剧本编辑。当前章节未采用的改稿不能混入准备内容。
- [x] 浏览、查看预填、临时切换后退出再查列表，无空方案、任务、额外模型请求或费用。

## Comments

- 从集成基线 `fdd7249ff` 建票树，合并 02、03 至 `315a169b5`。首次 Chrome 跑 `front/tests/chapterScriptBasis.browser.mjs` 等待「新建拍摄方案」4 秒失败。添加入口后发现「返回剧本」未调用关闭函数，修复后完整通过。使用 Node 24、本机 Chrome、独立 SQLite 和回环提供方，测试各自重建数据库。仅样本准备时明确点击分析与转换，未接外部模型或制作媒体。
- `chapterCanvas.browser.mjs` 通过，仅标题章从画布看到尚未采用正式剧本，可回章节手写。复验保留 02 的直接创建与回执恢复。`chapterScriptBasis.browser.mjs` 章 e44b29ce 的 A 稿待确认，B 稿同名两人确认未使 A 获准。按 A 的留存身份确认后，另一 375×812 会话可见正式动作、参与者、3.5 元对白，未混入 B 的新增句或本机改写。退出重读列表仍无方案，另一会话未发出 API 写请求。已有方案继续经列表打开。
- `shootingPreparation.browser.mjs` 章 ebf86a1c 的受控超时留下缺证，显示最近章节分析失败并能进故事理解。章 2a043f99 的已确认空清单可准备空镜。均读到「不可露出窗外。」并返回，前后正式章相同，各 1 次准备样本的回环请求，浏览增量 0。任务状态仅作提示，不替代剧本留存资格。专业设计与自动文字分镜共享此准备判断，本票未实现发起任务。
- `chapterContinuity.browser.mjs` 通过，插叙章 47a2e43c 第 3 场从第 1 场追溯空间位置、外观、认知、未完动作及时间的原句，退出剧本不变。该脚本运行期间合入 03，插叙样本在页面重载后执行。前端类型检查、准备组件 ESLint、浏览器清单解析通过。
- 旧分镜草稿保留读取恢复。旧「生成分镜」菜单及 `draft=new` 新建路径已撤下，以下旧脚本直接引用它们，未作为本票通过项，后续需迁移相应的起点或断言。‘chapterDelivery.browser.mjs’、‘storyboardDivisionClues.browser.mjs’、‘storyboardDivisionNotes.browser.mjs’、‘storyboardDivisionPreview.browser.mjs’、‘storyboardDraft.browser.mjs’、‘storyboardFreshJourney.browser.mjs’、‘storyboardInlineNotes.browser.mjs’、‘storyboardManualNotes.browser.mjs’、‘storyboardModelLock.browser.mjs’、‘storyboardNoteConflict.browser.mjs’、‘storyboardNovel.browser.mjs’、‘storyboardObjectJourney.browser.mjs’、‘storyboardOnlyNotes.browser.mjs’、‘storyboardOriginalDivision.browser.mjs’、‘storyboardProductionValue.browser.mjs’、‘storyboardRecovery.browser.mjs’、‘storyboardRepairLayout.browser.mjs’、‘storyboardResponsive.browser.mjs’、‘storyboardReuseJourney.mjs’、‘storyboardSemanticLayout.browser.mjs’、‘storyboardShootingStrategy.browser.mjs’、‘storyboardSourceCoverage.browser.mjs’、‘storyboardVoice.browser.mjs’。
