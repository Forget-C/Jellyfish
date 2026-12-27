# S10a 独立试拍验收索引

## 当前结论（3699e8f57）

**尚不能同版签收。** [复建入口](replay.md)按原票清单顺序核对。96 票、193 条内部直接依赖，375 条条件中 **18 通、350 部、7 待、0 缺**。通仅限受控样本。与 9776bf5dd 相比，25.4、39.4 从待转通，66.1、66.3、66.4、72.4、73.4、81.3、81.4、92.4 从待转部。以下覆盖历史同号行，其他条件沿用最近一次记录。未在此提交上重跑全部脚本，缺项计数不表示实现完整。

| 票 | 当前条件 | 依据及边界 |
|---|---|---|
| [25](../issues/25-participant-references.md) | 1部 2部 3部 4通 | bc76aadd6 的[三入口实收](../issues/31-dynamic-text.md)验证同名歧义阻断、青年与老年两组各一张正面图，逐张比对用途、顺序和字节。未验证替身及默认回退 |
| [31](../issues/31-dynamic-text.md) | 1部 2部 3待 4待 | 补证标题“31.4”指动态正文实收。按票面，补强的是前两条。近景普通文字保留，动态位置改为逆光，重开仍有三段。未证明普通依据自动记录、改代号后失效定位与重复处理、展开超限保护 |
| [35](../issues/35-intelligent-resume.md) | 1部 2待 3待 4部 | 4d7013a8b 双窗编辑权转移、暂缓、明确续轮和重放通过。实际文本 Worker 接管和触限后定量追加仍待验 |
| [39](../issues/39-waiting.md) | 1部 2部 3部 4通 | a13fdb7ad 固定 7000 ms 帧后刷新，后段未勾选，运行、任务、媒体请求仍各两条，另行确认才增至三条。未验动态来源自行就绪且页面不刷新的路径 |
| [66](../issues/66-handoff-limits.md) | 1部 2部 3部 4部 | d6ba97557 修复首帧与主体视频混用仍可执行。外图、修正图、主体视频分三次提交，均核对单项字节及下载。未验画布内裁剪、处理链展示、混合参考顺序及全部必需项缺失组合 |
| [72](../issues/72-navigate-playback.md) | 1部 2部 3部 4部 | fa00643a4 临时顺序退出恢复，另用公开 PUT 正式调序，重开停在新首镜缺口。未验调序按钮、已有验收材料及下游引用 |
| [73](../issues/73-player-focus.md) | 1部 2部 3部 4部 | 同轮后台发布备选图后仍播放原视频，地址与焦点不变，进度增加。未验比较、下载勾选和输入同时保持 |
| [81](../issues/81-review-evidence.md) | 1部 2部 3部 4部 | 8779eaec7 修复实收无音轨仍报声音风险。眼镜左右位置、无法判断说明与证据区间重开可查，换料未重写。未证明完整交接动作。当前验收剥离音轨，声画正例受阻 |
| [92](../issues/92-public-replay.md) | 1部 2部 3待 4部 5部 | 复用 35 待答及后继重放，不重复计算。未串联撤权、迟到、取消、删除与新增使用，未证明跨轮累计 |

**仍待直接验证的七条**为 27.3 技术重试、30.3 仅移动与多卡独立采用、31.3 重排和重复、31.4 超限、35.2 文本 Worker 恢复、35.3 触限追加、92.3 联合竞争。其余部分验证项仍保留各票限制。

F-10 交给 S02e.6 核对[共享执行约定](../../../docs/development/design/shared-agent-execution.md)。首败观察到已用时间从 2/300 变为 0/300。每轮独立 300 秒，无法从轮次时间判断操作累计。当前 continue/defer 只能新开一轮或暂缓，缺少操作级增量、原授权累计和上限回执。34 的事先授权不能证明触限后追加。规划、编写、审查和修正续轮均未签收，文本 Worker 接管和未知外发先核实仍待验。媒体恢复另计，未知用量与真实费用保持未知。

## 历史快照（9776bf5dd）

**未满足全阶段同版签收条件。** 96 票、193 条直接依赖，375 条条件中 **16 通、342 部、17 待、0 缺**。通限于已记录的受控样本，部含部分验证和仅有关联步骤证据，待表示未找到直接验证。缺仅统计原表明确标为缺实现的条件，归零不代表实现完备。没有在合并头重跑全部脚本。见[复建入口](replay.md)、[双线审查修复](review-fixes.md)和[助手复验](assistant-baseline.md)。

本表按票号与条件序号覆盖下方历史结论。其余条件沿用原证据等级。新增六个样本通过（06.4、27.4、29.4、34.3、75.1、94.4），29.3 从待转部，34.4 从缺转部。160 故事、91 场景仍用原表反查。故事 7 和 A-04、故事 58 和 D-09 的旧受阻判断分别由 06 和 34 取代，均保留未验范围。

| 票 | 当前条件 | 新证据与限制 |
|---|---|---|
| [06](../issues/06-borrow-material.md) | 1部 2部 3部 4通 | 双项目都有权时按 ID 引用，移除接收方使用后来源仍可读。失权编译阻断。未授予临时跨项目权限，未验真实任务、选片和 Worker 外发 |
| [27](../issues/27-free-prompt.md) | 1部 2部 3待 4通 | d117b2458 修正文中心遮挡。单稿和多稿各六次文本，媒体与验收零。唯一稿仍需显式批准，自动填入缺预授权，技术重试待验 |
| [29](../issues/29-whole-prompt.md) | 1部 2部 3部 4通 | 713fb846b 同卡互斥、三卡四稿逐卡决定、撤销重做及另会话读回。未验证复合引用与执行时旧要求清除 |
| [34](../issues/34-prompt-review.md) | 1部 2部 3通 4部 | 0f948b7cb 实现授权修正，停滞即停，有新依据且获准最多追加一次。c9e4329ed 修复架构检查首败，复用受控读取并保留回执，四组通过。未覆盖全部编写来源、图片及未决外发恢复 |
| [74](../issues/74-originals.md) | 1部 2部 3部 | 6d7c9e1ff 桌面及窄屏复验通过。先撤权可能关闭面板而无 POST，改在请求发出时撤权，403 无替代下载。历史超时无轨迹，物理缺件未验 |
| [75](../issues/75-production-list.md) | 1通 2部 3部 | 可选 CSV，四份下载与六项用途对账。未逐项构造敏感字段 |
| [93](../issues/93-free-journey.md) | 1通 2通 3通 4部 | a794fa994 串行复验后 8e50da344 单独补验四张图尺寸与位置标记，章节定位未逐击 |
| [94](../issues/94-chapter-journey.md) | 1通 2通 3通 4通 5部 | 新 A 38ab7b97，历史副本 511a0b38，报告 b1e59453、8a4f8df0，媒体三次、文本十次、验收两次。历史同批，跨批另见 80，上游写入未逐表核实 |
| [95](../issues/95-layout.md) | 1通 2部 3部 4部 5部 | e682fa3f0 记录 40 组和四组草稿同进程通过，分母仍为 40。未覆盖非空报告、助手差异和所有遮挡，93 尺寸补验后未再跑矩阵 |

### 审查与兼容性

- Standards 的 21 主按钮、42～47 风险项排除、51 取消失败保留勾选、任务续收文档已修。37 主备拍法和旧稿历史归属补测。Spec 的 50 单图截断、57 不完整结果比较、87～88 失权后原位置保护已复验对应分支。以上补证未覆盖各条全部组合，沿用原等级。92 仍缺撤权、取消删除及智能接管联合恢复。
- 8e3330f14 后端全量 3297 项，3033 通过、264 跳过（231 MySQL、33 存储），原 11 个失败均通过。该版 typecheck 通过、Pylint 10/10。审查修复线前端沙箱 37 失败，隔离复跑 152 通过。c9e4329ed 最终专项 54 通过、25 未选，整稿互斥 SQLite 50 通过、2 未选。不同版本不累加。
- [84](../issues/84-new-review.md) 的 6dabe364c 移除旧 POST `/api/v1/studio/generation-canvases/{canvas_id}/checks/{card_id}/reports/{report_id}/repairs/{repair_id}/review`，调用返回 404。旧 reports 仍可查，当前材料重新预检确认后形成独立报告。旧库升级未实测。29 同一卡片多稿审批需逐组互斥选择，否则 422。
- [S09a 合并点](#跨阶段责任)仍按 75775e94b 对照。除同路径 designPrompt.ts 和不同路径同名制作位置模型外，合并时保留 video_plan、手动重建和选片，复核 34 的新引文与授权上限，重生客户端后复跑 19、24、26、34、44、94。未合并其他阶段。V5、V6 未进入，V7 未执行。

## 历史快照（55c248652，含后附 06 补证）

以下表格和原始判断保留用于追溯。最新状态以顶部增量为准。

基线 `3d074dc0d`，资料截止 `55c248652`。**尚不能按同一版本签收全阶段。** [规格](../spec.md)及各票保留原状态。下表按票面清单自上而下编号，点击票名可查原始条件、入口、首个偏差、处理、脚本、实收和重读。未记载的偏差或复验按未知处理。不同提交的样本独立保留，不推定在截止版本重跑过。

- **通** 表示原记录中的合成样本符合该条件。**部** 表示只有部分证据或关联步骤证据，不能据此认定本条已完整执行。**待** 表示未找到本条件的直接验证。**缺** 表示明确缺少实现。条件计数只描述证据范围，不计算通过率。
- 96 票的直接前置逐行去重核对，共 193 条边，无环，无悬空引用。首批为 01、02、04、06、24、27、36、85。96 的九个直接前置均有追加记录，仍有未验项。06 缺跨项目借用，34 缺有限修正，依赖这些能力的分支受阻。
- 任何实收偏差、越权、未知时重发、自动提交后段、错送历史、覆盖人工决定、丢失选片或文件保护都阻止对应验收。未观测用量未知。待核实的外发先查原任务和回执，不自动重发。

## 验证范围与首败

| 层次 | 实际 | 保留项 |
|---|---|---|
| V1 规则 | 01、02、07、14、24、26、36、66 的公开保存、规则与预检部分通过 | 02 混合排序规则 1267 在更换排序规则后通过，原环境未证明修复。66 未声明能力、裁切与格式未验全 |
| V2 调度恢复 | 45～51、92 的断线、查询、取消及发布专项部分通过。92 复跑 MySQL 和 SQLite 各 8 项通过 | 35、92 未执行完整 F-10 追加、接管、重放及累计核对，89 删除和撤权联合竞争未闭合 |
| V3 专项 | 24、44、64、69、80 分验代号、三入口、固定帧、版本隔离及历史另存 | 27 助手遮挡正文、74 在 390 宽撤权超时的失败保留。编辑入口和桌面复验不抵销原失败 |
| V4 相邻组合 | 16→18、42→43、64→69、80→83 各步证据另见票据，94 串联其中部分路径 | 历史第五批另存第二批与优化没有在 94 同一旅程验证 |
| 独立试拍 | 93 与 94 各自的受控样本通过，详见下方 | 未联验真实交付、真实质量或全部布局交错 |
| V5、V6、V7 | V5 已交付 B 制作、V6 章节全程未进入。V7 真实质量与成本未执行 | 受控结果不能证明语义、真实费用或未观测用量 |

[助手基线](assistant-baseline.md)记录原脚本定位与修后结果，05、77、83 分查具体写入。无验收卡及要求时不生成报告。`55c248652` 追加的主旅程复验保留首败（旧断言期待外发另一同名卡），改验仅 target 后通过。主旅程、媒体与修复脚本用独立 SQLite，另用 MySQL 和 Worker 执行 `node front/tests/checkDirect.browser.mjs --repair`，重开五份独立报告，无新增 repair_id。未覆盖 77 全部材料选择及取消。

集成记录中 `66ce6f5f2` 后端全量 3293 项，3020 通过、11 失败、262 跳过。首败 split 预检报 REFERENCE_STORAGE_UNAVAILABLE，基线同环境 11 项均通过。24 补齐存储夹具（`0c88fda20`），`77ea5f8a2` 重跑这 11 项通过，不能推断其余全量均在新版通过。

## 从空库复建

在无项目 .env 的独立树使用 Node 24、Chrome、ffmpeg、已装依赖的 Python。每次用新的 MySQL 8.0.39 临时容器和隔离文件目录，空库名按票为 jellyfish_check_s10a93_、jellyfish_check_s10a94_ 或 jellyfish_check_s10a95_ 加随机后缀。清空环境，仅传 HOME、PATH、CANVAS_TEST_PYTHON、指向本机随机端口独占库的 CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。确认各票端口空闲，在仓库根目录串行执行。仅用脚本的合成内容和本地受控服务。每轮记录新回执，旧编号只用于对照。

1. 93（`a6bf3d0bf`，29393、28393）运行 `node front/tests/freeTrialJourney.browser.mjs`。一级直建，晨光单图无位置，补镜 door 后关联 first，再集中重做夕阳三图，选索引 1 和实拍。旧运行仍无位置，纯参考不入候选。最初找不到带图标按钮、首次保存前 404，改按可操作入口和保存回执核对。两图夹具失败仍未验。
2. 94（`f6253aeb9`，29394、28394）运行 `node front/tests/corridorJourney.browser.mjs`。章节无方案直建 A，door 的 start 关联 sun 三图卡，另两段用 7+5 秒、生成 8+5 秒。首次以交接文字判断等待失败。仅明确绑定 manual 的待选输出才阻断后段。确认前两项，选图索引 1（8510c04c）和前段 c580a36b，固定 7000 ms 绿色帧 a7721a21。另行确认后段，首帧字节相等，成果 3a077bd3。连播 8、5 秒，下载原件及清单。另存图 905a0848 送验，再选择原生成卡同一产物验收，明确优化为“林渡站在工厂走廊，顶光柔和”。新上下文读回报告 1887bc8c、9ab6250a、选片及固定用途。媒体 3、验收 2、文本 10 次。脚本混合 UI 和公开 API，详见票内分工。
3. 95（29395、28395）运行 `CANVAS_LAYOUT_MATRIX=1 node front/tests/freeTrialJourney.browser.mjs`。[40 组明细](../issues/95-layout.md)逐组列出十种视口、两种语言、两种主题。混语修正后脚本 40/40 通过，仍仅晨光、夕阳两次请求。未逐组提交、验报告正文及所有遮挡。

A 的对照按各票独立复建，未证实全部状态共存。93 首跑保留未关联卡，14 只规划，21 保留手改，94 绑定后确认前观察待承接，重开检查已选片，07 用 designScopes.browser.mjs 采用本镜例外。24 用 CANVAS_REFERENCE_ORDER=1 运行 singleCard.mysql.mjs，编辑代号 @图片3 变 @图片4，实际仍用原第 2 图。此为单独对照，不能充当 A 的代号实收。文件保护另查 88，临时库不作为交付物。

## 跨阶段责任

- S02b 与 S03 仅复用已接入的执行、审批与差异核对路径。S02c、已合入 S02e 见 05、16、27～35、77、83，完整助手执行图、委派和跨步骤恢复留 S02e.6。S02d 权限与 S12a 原件保护见 86～89。保留 S02c 第 32 票、F637、Q64、章节、人物、文件及历史 80～84 原结论。
- S09a `75775e94b` 只读比对。两端均新增 front/src/pages/aiStudio/designPrompt.ts，合并时统一 draftDesignPrompt，保留动作、对白、停顿、参与者、静态 image 和分段留量。S09a backend/app/schemas/studio/production_position.py 与本阶段 backend/app/schemas/generation_canvas.py 有同名 ShotProductionPosition，路径不同。统一稳定 position_id 与用途，保留画布 use_seconds、selection、external_sources、manual_rebuild，避免 OpenAPI 名冲突。合并后重生客户端，复验两端走廊、24、26、44、94，不在此合并。
- S09b 用 A 对照首次交付另建 B，验证无配对的 A 不变。S10b 仅用真实 B 重验预检实收、承接、选片、原件及验收建议。S11 验两类画布助手接续，S12b 验跨任务、报告、原件的释放与删除保护，S13 验跨区往返。以上均未代签。

## 逐票与条件

共 375 条。通 10、部 345、待 18、缺 2。

| 入口及证据 | 直接前置 | 条件序号与状态 | 观测范围或限制 |
|---|---|---|---|
| [01 自由画布直建](../issues/01-free-canvas.md) | 无 | 1通 2通 3部 4通 | 同名搜索、另一会话与越权对照通过，未单验最近选择器 |
| [02 章节画布直建](../issues/02-chapter-canvas.md) | 无 | 1部 2部 3部 4部 | 章节直建，混合排序规则曾报 1267，0900 环境通过 |
| [03 独立保留的旧画布](../issues/03-retained-canvas.md) | 02 | 1部 2部 3部 | 可用旧画布重开，未作历史迁移 |
| [04 手动补镜与概览](../issues/04-manual-shot.md) | 无 | 1部 2部 3部 4部 | 补镜与概览，旧交付仅合成 |
| [05 助手补镜与去向](../issues/05-assistant-intent.md) | 02、04 | 1部 2部 3部 4部 | 助手去向与同章隔离，完整执行图留 S02e.6 |
| [06 指定资料借用](../issues/06-borrow-material.md) | 无 | 1部 2部 3部 4部 | 自由画布 ID 借用，跨项目未实现，Worker 外发未验 |
| [07 设计范围与例外](../issues/07-design-scope.md) | 04 | 1部 2部 3部 4部 | 本镜例外与共同要求，跨画布复制未验 |
| [08 具体参与者与造型](../issues/08-participants.md) | 04 | 1部 2部 3部 4部 | 双造型安排，正式演员与实际收图未验 |
| [09 拍法与制作位置](../issues/09-positions.md) | 04 | 1部 2部 3部 4部 | 画布位置身份，未联验真实方案 |
| [10 关联已有尝试卡](../issues/10-link-attempts.md) | 09 | 1部 2部 3部 4部 | 关联尝试卡，唯一位置自动预选与视频未单验 |
| [11 转移与解除归属](../issues/11-move-attempt.md) | 10 | 1部 2部 3部 | 解除后重开，离线恢复未验 |
| [12 外部素材参与制作](../issues/12-external-take.md) | 09 | 1部 2部 3部 | 外制参与，音频与选片另查 |
| [13 备选拍法](../issues/13-alternatives.md) | 09 | 1部 2部 3部 4部 | 备选范围，备选内多卡重排未验 |
| [14 选模与只规划](../issues/14-manual-plan.md) | 09 | 1部 2部 3部 4部 | 规划未实际制作 |
| [15 手调接点与时长](../issues/15-segment-joins.md) | 14 | 1部 2部 3部 4部 | 计划时长，原件实长另见 94 |
| [16 智能规划接点](../issues/16-smart-plan.md) | 15 | 1部 2部 3部 4部 | 两段智能安排，超过两段未验 |
| [17 分段换模与局部重排](../issues/17-replan-models.md) | 10、16 | 1部 2部 3部 4部 | 异模差异，规划期间并发变更未验 |
| [18 规划后按需建卡](../issues/18-create-cards.md) | 10、12、14 | 1部 2部 3部 4部 | 按需建卡，未实发多参考 |
| [19 补缺、落位与重放](../issues/19-fill-place.md) | 11、18 | 1部 2部 3部 4部 | 补缺与额外尝试，未实发 |
| [20 自动配置原位更新](../issues/20-update-cards.md) | 18 | 1部 2部 3部 4部 | 原位更新，已有媒体历史未单验 |
| [21 手改配置核对](../issues/21-config-review.md) | 20 | 1部 2部 3部 4部 | 手改保护和撤销，限合成配置组合 |
| [22 生成卡正文区](../issues/22-card-editor.md) | 10 | 1部 2部 3部 4部 | 正文编辑，未走真实单卡提交 |
| [23 镜头主操作与快捷入口](../issues/23-shot-action.md) | 19、21、22 | 1部 2部 3部 4部 | 快捷操作，新建即编写及批量未验全 |
| [24 实际参考与代号](../issues/24-actual-references.md) | 无 | 1部 2部 3部 4部 | 有序多图重排与失效阻断，主体和首帧冲突未验 |
| [25 人物参考择图](../issues/25-participant-references.md) | 08、24 | 1部 2部 3部 4待 | 人物择图未单独提交，原视频回归不可替代 |
| [26 按设计编写](../issues/26-design-prompt.md) | 07、13、15、22、24 | 1部 2部 3部 4部 | 结构化设计，复杂引用与完整拍法未验 |
| [27 无镜头智能编写](../issues/27-free-prompt.md) | 无 | 1部 2部 3待 4部 | 迟到候选未覆盖手写，直接点击正文曾被拦截，技术重试待验 |
| [28 按镜头智能编写](../issues/28-smart-prompt.md) | 26、27 | 1部 2部 3部 4部 | 单卡助手，多段留量与历史隔离未验 |
| [29 整份正文采用](../issues/29-whole-prompt.md) | 28 | 1部 2部 3待 4部 | 单卡整稿，多卡候选批选未验 |
| [30 迟到候选保护](../issues/30-stale-prompt.md) | 29 | 1部 2部 3待 4部 | 迟到与撤权，仅移动及多卡采用未验 |
| [31 动态文字与执行预览](../issues/31-dynamic-text.md) | 07、22、24 | 1部 2部 3待 4待 | 动态执行预览，超限与外发用途未验 |
| [32 设计变动与表达复用](../issues/32-design-impact.md) | 26、31 | 1部 2部 3部 4部 | 共同要求草稿，历史输入差异和跨对象反写未验 |
| [33 建卡后分批编写](../issues/33-batch-writing.md) | 23、30 | 1部 2部 3部 4部 | 分批按设计编写，智能失败重试与恢复未验 |
| [34 提示词审查与有限修正](../issues/34-prompt-review.md) | 28、31 | 1部 2部 3缺 4缺 | 单卡与邻段只读审查，有限修正未实现 |
| [35 智能工作中断与追加](../issues/35-intelligent-resume.md) | 17、33、34 | 1部 2待 3待 4部 | 待答与暂缓，触限追加及实际接管未验 |
| [36 单卡保存与正式预检](../issues/36-single-run.md) | 无 | 1部 2部 3部 4部 | 视频参考实收，演员或造型引用未验 |
| [37 单卡受理与占用](../issues/37-single-receipt.md) | 10、36 | 1部 2部 3部 4部 | 同卡受理，异卡同时外发组合未验 |
| [38 生成控制与画布成果](../issues/38-shared-views.md) | 10 | 1部 2部 3部 4部 | 双视图，任务在途矩阵未验 |
| [39 等待与前置定位](../issues/39-waiting.md) | 24、38 | 1部 2部 3部 4待 | 前置定位，实时刷新与任务记录未联验 |
| [40 筛选与跨层勾选](../issues/40-filter-selection.md) | 39 | 1部 2部 3部 4部 | 清单勾选，跨场和历史未联验 |
| [41 默认范围与主动重做](../issues/41-default-selection.md) | 12、13、40 | 1部 2部 3部 4部 | 默认范围，历史截断及验收失败组合未验 |
| [42 核对本次生成](../issues/42-range-preview.md) | 31、36、41 | 1部 2部 3部 4部 | 提交前核对，多源顺序与音轨未逐项实测 |
| [43 确认就绪子集](../issues/43-submit-ready.md) | 37、42 | 1部 2部 3部 4部 | 三图加八秒，换模撤权并发未逐项注入 |
| [44 三入口实收对照](../issues/44-entry-parity.md) | 25、43 | 1部 2部 3部 4部 | 视频入口对照，图片三入口及正式造型未验 |
| [45 集中受理重放与调度](../issues/45-lost-receipt.md) | 43 | 1部 2部 3部 4部 | 独立恢复，空回执仍待核实 |
| [46 外发断点与远端追查](../issues/46-remote-check.md) | 37 | 1部 2部 3部 | 可追查断点，未强杀进程 |
| [47 无法查回的请求](../issues/47-unknown-send.md) | 46 | 1部 2部 3部 4部 | 受控接收后断线，远端迟到未验 |
| [48 按实际依据发布](../issues/48-publish-basis.md) | 31、37 | 1部 2部 3部 4部 | 输入变化，素材顺序与用途独立变更未验 |
| [49 原成果分步恢复](../issues/49-resume-file.md) | 46、48 | 1部 2部 3部 4部 | 查询下载发布恢复，连续失败上限未验 |
| [50 未完整多图结果](../issues/50-partial-set.md) | 48 | 1部 2部 3部 4部 | 不完整结果，未注入第三张写入中断 |
| [51 多任务取消与迟到](../issues/51-cancel-runs.md) | 43、46、48 | 1部 2部 3部 4部 | 取消与迟到，撤权交错未验 |
| [52 卡片历史与任务中心](../issues/52-run-details.md) | 47、50、51 | 1部 2部 3部 4部 | 一条文本运行，混合状态和媒体复制未验 |
| [53 成果分类与来源](../issues/53-result-browser.md) | 12、38 | 1部 2部 3部 4部 | 成果浏览，跨权限与提取音轨未验 |
| [54 按受理时位置汇集历史](../issues/54-position-history.md) | 11、37、53 | 1部 2部 3部 4部 | 历史归属，备选与片段混合未验 |
| [55 退出独立运行历史入口](../issues/55-retire-history.md) | 52、54 | 1部 2部 3部 | 任务与卡历史同节点，跨权限未验全 |
| [56 按位置独立选片](../issues/56-choose-result.md) | 13、54 | 1部 2部 3部 4部 | 正式选片，视频下游组合未验 |
| [57 版本比较与素材备注](../issues/57-compare-results.md) | 56 | 1部 2部 3部 4部 | 比较与备注，撤权后已解码原件回收未验 |
| [58 复用历史配置与再生成](../issues/58-retry-result.md) | 56 | 1部 2部 3部 4部 | 历史输入，另行授权走 API，模型退役未验 |
| [59 切换正式拍法](../issues/59-switch-take.md) | 56 | 1部 2部 3部 | 整镜切换仅 API，连播另验 |
| [60 重新分段与选片去向](../issues/60-remap-segments.md) | 17、21、59 | 1部 2部 3部 4部 | 重分段，手改与补卡共同撤销未验 |
| [61 调序、拆合与删镜](../issues/61-edit-shots.md) | 56 | 1部 2部 3部 4部 | 调序拆镜，删镜联合下游和验收未验 |
| [62 选片原件不可用](../issues/62-missing-file.md) | 56 | 1部 2部 3部 | 缺件，运行中撤权外发未验 |
| [63 从成果取帧与音轨](../issues/63-extract-media.md) | 53 | 1部 2部 3部 | 首帧取零，非零起始时间戳未验 |
| [64 人工选帧承接](../issues/64-fixed-frame.md) | 15、39、56、63 | 1部 2部 3部 4部 | 固定第七秒，已有首帧覆盖未验 |
| [65 动态末帧与在途保护](../issues/65-follow-frame.md) | 48、64 | 1部 2部 3部 4部 | 固定和跟随，跨端竞争未验 |
| [66 异模素材与冲突](../issues/66-handoff-limits.md) | 14、25、39 | 1待 2部 3待 4待 | 越界参数已阻断，实际受控承接另见 94 |
| [67 换片并指定更新参考](../issues/67-replace-inputs.md) | 65 | 1部 2部 3部 4部 | 指定更新，保存冲突孤立文件未验 |
| [68 实际连续性与后续决定](../issues/68-continuity.md) | 07、53 | 1部 2部 3部 4部 | 当前输入与剧情摘录，跨镜隔离未验 |
| [69 四类版本独立复验](../issues/69-independent-results.md) | 50、51、57、65 | 1部 2部 3部 4部 | 四类版本联验，取消删除竞争另查 89、92 |
| [70 按范围预览设计](../issues/70-design-preview.md) | 38 | 1部 2部 3部 | 设计预览仅正式已选图片，失效来源未验 |
| [71 正式选片连播](../issues/71-play-selections.md) | 59、62、70 | 1部 2部 3部 4部 | 选片连播，跨场及真实缺件未联验 |
| [72 切镜、切段与临时顺序](../issues/72-navigate-playback.md) | 57、71 | 1部 2部 3部 4待 | 临时试看，正式编辑调序未联验 |
| [73 全屏操作与媒体释放](../issues/73-player-focus.md) | 72 | 1部 2部 3部 4待 | 焦点及释放，后台发布时保持未验 |
| [74 按用途交接原件](../issues/74-originals.md) | 59 | 1部 2部 3部 | 桌面三份下载通过，390 宽撤权超时未同条件复验 |
| [75 可选制作说明清单](../issues/75-production-list.md) | 57、74 | 1部 2部 3部 | 清单与重复使用，物理失效未验 |
| [76 验收准备与独立要求](../issues/76-prepare-review.md) | 07、54 | 1部 2部 3部 4部 | 准备材料，设计变化无自动差异提示 |
| [77 助手整理验收要求](../issues/77-assistant-requirements.md) | 76 | 1部 2部 3部 | 助手要求，关联变化再授权未验 |
| [78 直连材料与单份检查](../issues/78-review-inputs.md) | 76 | 1部 2部 3部 4部 | 单份检查，限直连材料样本 |
| [79 逐份、共同及顺序检查](../issues/79-multi-review.md) | 13、78 | 1部 2部 3部 4部 | 多份顺序，同组混合输入与产物未验 |
| [80 历史另存后送验](../issues/80-historical-review.md) | 56、78 | 1部 2部 3部 4部 | 历史另存，选片连接与换料经 API |
| [81 产出依据与证据边界](../issues/81-review-evidence.md) | 78 | 1部 2部 3待 4待 | 图片证据，眼镜及声画案例未验 |
| [82 验收建议与定位](../issues/82-optional-advice.md) | 56、81 | 1部 2部 3部 | 问题定位，历史成果与多源跳转未验 |
| [83 按所选问题优化](../issues/83-optimize.md) | 30、82 | 1部 2部 3部 4部 | 选择优化，等待时改动及放弃未走完浏览器 |
| [84 再次验收与旧流程退出](../issues/84-new-review.md) | 79、80、82 | 1部 2部 3部 4部 | 再次验收，旧库升级未验 |
| [85 暂存与正式保存冲突](../issues/85-save-recovery.md) | 无 | 1部 2部 3部 4部 | 保存冲突，跨租户同 ID 未验 |
| [86 双窗接管与跨设备冲突](../issues/86-edit-takeover.md) | 56、85 | 1部 2部 3部 4部 | 双窗接管，跨设备用不同上下文 |
| [87 只读、撤权与访问失效](../issues/87-permissions.md) | 01、02、06、43、48、57 | 1部 2部 3部 4部 | 权限检查，未覆盖接管各时点 |
| [88 同一原件多处保护](../issues/88-usage-guards.md) | 67、80 | 1部 2部 3部 4部 | 多处保护，跨项目与在途组合未验 |
| [89 删除竞争与迟到](../issues/89-delete-race.md) | 47、51、61、88 | 1部 2部 3部 4部 | 删除竞争，新增使用与迟到组合未验 |
| [90 跨入口定位与返回](../issues/90-navigate-back.md) | 55、63、82 | 1部 2部 3部 4部 | 定位返回，堆叠只定位到组 |
| [91 正式内容与本机浏览恢复](../issues/91-reopen.md) | 45、68、72、86 | 1部 2部 3部 4部 | 重开，切拍法与承接双端未联验 |
| [92 隔离并发与回执联合复验](../issues/92-public-replay.md) | 35、45、49、86、87、89 | 1部 2部 3待 4待 5部 | MySQL 与 SQLite 各八项，撤权取消删除及触限未串联 |
| [93 自由画布试拍全程](../issues/93-free-journey.md) | 01、44、58、91 | 1通 2通 3通 4部 | 无项目试拍，章节定位未逐击 |
| [94 章节走廊试拍全程](../issues/94-chapter-journey.md) | 05、16、33、44、66、69、75、83、91 | 1通 2通 3通 4部 5部 | 历史图同属当前三图，未逐表排查上游 |
| [95 四十组布局与可达性](../issues/95-layout.md) | 23、30、73、90、91 | 1通 2部 3部 4部 5部 | 40 组脚本，未全验报告正文与弹层遮挡 |
| [96 同版验收与跨阶段交接](../issues/96-handover.md) | 03、32、60、77、84、92、93、94、95 | 1部 2部 3部 4部 5部 | 索引及复建，前置验收仍受阻 |

## 故事反查

按规格故事编号反查上表票号和原始记录。每行保留待验范围，未将关联票的样本通过扩展为整条故事通过。

| 故事 | 需求 | 票号 | 结论 |
|---|---|---|---|
| 1 | 从一级「画布」直接创建自由画布 | [01](../issues/01-free-canvas.md)、[93](../issues/93-free-journey.md) | 01、93 直建样本通过 |
| 2 | 从章节「画布」直接创建本章的画布 | [02](../issues/02-chapter-canvas.md)、[94](../issues/94-chapter-journey.md) | 02、94 直建样本通过 |
| 3 | 能凭文字或现有参考直接使用生成卡 | [01](../issues/01-free-canvas.md)、[22](../issues/22-card-editor.md)、[27](../issues/27-free-prompt.md)、[36](../issues/36-single-run.md)、[93](../issues/93-free-journey.md) | 待完整复验 |
| 4 | 在空白画布手动补镜或请助手围绕指定内容补镜 | [04](../issues/04-manual-shot.md)、[05](../issues/05-assistant-intent.md)、[93](../issues/93-free-journey.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 5 | 明确区分在此补镜与为本章另建拍摄方案 | [02](../issues/02-chapter-canvas.md)、[05](../issues/05-assistant-intent.md) | 待完整复验 |
| 6 | 意图不清时看到两种去向并自行选择 | [05](../issues/05-assistant-intent.md) | 05 常见措辞部分通过 |
| 7 | 可以只选试拍中的指定资料供其他工作参考 | [06](../issues/06-borrow-material.md) | 跨项目受阻 |
| 8 | 从章节列表认出直接创建的画布并按名称或封面重开 | [02](../issues/02-chapter-canvas.md)、[03](../issues/03-retained-canvas.md) | 待完整复验 |
| 9 | 仍可使用已独立保留的有效内容，并能看出不可用的来源 | [03](../issues/03-retained-canvas.md)、[96](../issues/96-handover.md) | 待完整复验 |
| 10 | 依赖正式剧本的操作单独说明所缺条件 | [02](../issues/02-chapter-canvas.md)、[05](../issues/05-assistant-intent.md)、[07](../issues/07-design-scope.md) | 待完整复验 |
| 11 | 在镜头卡上看到镜号、名称、可用场次、画面声音、时长、参与对象和制作概况 | [04](../issues/04-manual-shot.md)、[09](../issues/09-positions.md) | 待完整复验 |
| 12 | 打开镜头先看到意图、画面、声音和可用依据，再展开细节 | [04](../issues/04-manual-shot.md)、[07](../issues/07-design-scope.md) | 待完整复验 |
| 13 | 可以仅添加本次需要的摄影、表演或声音要求 | [07](../issues/07-design-scope.md) | 待完整复验 |
| 14 | 从卡片查阅画布共同要求、场次补充、本镜安排及例外 | [07](../issues/07-design-scope.md) | 待完整复验 |
| 15 | 可以只改本镜或明确调整更大范围 | [07](../issues/07-design-scope.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| 16 | 通过画布、场次、镜头或关联卡进入同一份设计 | [07](../issues/07-design-scope.md)、[10](../issues/10-link-attempts.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| 17 | 按整镜和片段切换查看起止状态、交接和采用依据 | [09](../issues/09-positions.md)、[15](../issues/15-segment-joins.md) | 待完整复验 |
| 18 | 从设计变化定位受影响的片段、正文及成果 | [31](../issues/31-dynamic-text.md)、[32](../issues/32-design-impact.md)、[48](../issues/48-publish-basis.md) | 待完整复验 |
| 19 | 保留有效输入、暂缓处理或设为局部例外 | [07](../issues/07-design-scope.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| 20 | 改回原值或确认保留后消除重复提醒 | [32](../issues/32-design-impact.md) | 待完整复验 |
| 21 | 在镜头中辨认具体参与者、形象和各自的参考用途 | [08](../issues/08-participants.md)、[25](../issues/25-participant-references.md) | 待完整复验 |
| 22 | 同一镜头能有多张同用途的尝试卡，也能跨场保留一条连续动作 | [09](../issues/09-positions.md)、[10](../issues/10-link-attempts.md)、[13](../issues/13-alternatives.md) | 待完整复验 |
| 23 | 用独立内容卡接入实拍图片或视频 | [12](../issues/12-external-take.md)、[93](../issues/93-free-journey.md) | 待完整复验 |
| 24 | 能把整镜、指定片段或连续多段安排为备选拍法 | [13](../issues/13-alternatives.md)、[59](../issues/59-switch-take.md) | 待完整复验 |
| 25 | 只在确有缺项、冲突或能力不足时看到原因并定位 | [04](../issues/04-manual-shot.md)、[07](../issues/07-design-scope.md)、[08](../issues/08-participants.md) | 待完整复验 |
| 26 | 镜头卡按当前需要呈现一个主要操作 | [18](../issues/18-create-cards.md)、[23](../issues/23-shot-action.md) | 待完整复验 |
| 27 | 能选择「规划并创建」或「只规划」，并预先了解是否需要智能判断 | [14](../issues/14-manual-plan.md)、[16](../issues/16-smart-plan.md)、[18](../issues/18-create-cards.md)、[23](../issues/23-shot-action.md)、[33](../issues/33-batch-writing.md)、[35](../issues/35-intelligent-resume.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 28 | 首次按已有选择或可用默认模型准备，缺模型时仍能手工安排 | [14](../issues/14-manual-plan.md)、[18](../issues/18-create-cards.md) | 待完整复验 |
| 29 | 不同片段可用不同模型，重新规划默认保留各卡选模 | [17](../issues/17-replan-models.md)、[20](../issues/20-update-cards.md) | 待完整复验 |
| 30 | 整镜可拍时直接制作，必须分段时按动作、对白、机位和声画选择接点 | [14](../issues/14-manual-plan.md)、[15](../issues/15-segment-joins.md)、[16](../issues/16-smart-plan.md) | 待完整复验 |
| 31 | 看清预计、计划使用、计划生成与实际时长的差别 | [15](../issues/15-segment-joins.md)、[16](../issues/16-smart-plan.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 32 | 能手动拆合相邻片段、调整交接或重做一段规划 | [15](../issues/15-segment-joins.md)、[16](../issues/16-smart-plan.md)、[17](../issues/17-replan-models.md)、[60](../issues/60-remap-segments.md) | 待完整复验 |
| 33 | 起始图、结束图、关键画面、视频、外部制作或仅说明的内容按需安排 | [09](../issues/09-positions.md)、[12](../issues/12-external-take.md)、[14](../issues/14-manual-plan.md)、[18](../issues/18-create-cards.md) | 待完整复验 |
| 34 | 通过连线、镜头详情或生成卡关联同一制作安排 | [10](../issues/10-link-attempts.md) | 待完整复验 |
| 35 | 转移或解除归属时能保留提示词、实际参考、模型、历史和验收关系 | [11](../issues/11-move-attempt.md)、[61](../issues/61-edit-shots.md) | 待完整复验 |
| 36 | 仅补齐确实缺少来源的位置，重试时定位已建卡 | [11](../issues/11-move-attempt.md)、[18](../issues/18-create-cards.md)、[19](../issues/19-fill-place.md) | 待完整复验 |
| 37 | 新卡按顺序在镜头附近避让落位 | [19](../issues/19-fill-place.md) | 待完整复验 |
| 38 | 自动配置原位更新，手改过的相关配置集中核对 | [17](../issues/17-replan-models.md)、[20](../issues/20-update-cards.md)、[21](../issues/21-config-review.md) | 待完整复验 |
| 39 | 重新分段前核对位置对应和选片去向，必要时保留旧拍法 | [60](../issues/60-remap-segments.md)、[96](../issues/96-handover.md) | 待完整复验 |
| 40 | 从生成卡发起编写，镜头快捷操作也指向明确的目标卡 | [22](../issues/22-card-editor.md)、[23](../issues/23-shot-action.md)、[26](../issues/26-design-prompt.md) | 待完整复验 |
| 41 | 在素材之前看到所属镜头入口 | [22](../issues/22-card-editor.md) | 待完整复验 |
| 42 | 长正文能独立滚动，编写、手动编辑、执行预览和底部运行操作始终易找 | [22](../issues/22-card-editor.md)、[31](../issues/31-dynamic-text.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 43 | 结构化设计完整时默认按设计编写 | [26](../issues/26-design-prompt.md) | 待完整复验 |
| 44 | 可为单卡或一部分卡选择智能编写，未关联镜头时也可直接输入或请助手编写 | [27](../issues/27-free-prompt.md)、[28](../issues/28-smart-prompt.md)、[33](../issues/33-batch-writing.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 45 | 起始图、结束图和视频只取其所需的状态、动作及参考 | [26](../issues/26-design-prompt.md)、[28](../issues/28-smart-prompt.md) | 待完整复验 |
| 46 | 本次生成建议只影响本次授权的工作 | [16](../issues/16-smart-plan.md)、[27](../issues/27-free-prompt.md)、[28](../issues/28-smart-prompt.md)、[35](../issues/35-intelligent-resume.md) | 待完整复验 |
| 47 | 能在指定位置动态引用共同要求，其他设计文字保留编写时的表达 | [31](../issues/31-dynamic-text.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| 48 | 已选参考保持真实来源、结果位置及用途 | [24](../issues/24-actual-references.md)、[25](../issues/25-participant-references.md)、[31](../issues/31-dynamic-text.md)、[44](../issues/44-entry-parity.md) | 待完整复验 |
| 49 | 素材未到时先按交接要求写好后段 | [18](../issues/18-create-cards.md)、[24](../issues/24-actual-references.md)、[26](../issues/26-design-prompt.md) | 待完整复验 |
| 50 | 正文为空且只有一个有效结果时能直接填入并撤销 | [26](../issues/26-design-prompt.md)、[27](../issues/27-free-prompt.md)、[29](../issues/29-whole-prompt.md) | 待完整复验 |
| 51 | 助手更新时参考现有正文和最新要求，必要时完整改写 | [28](../issues/28-smart-prompt.md)、[29](../issues/29-whole-prompt.md)、[34](../issues/34-prompt-review.md) | 待完整复验 |
| 52 | 已有正文每次更新前都能完整对比、编辑候选或保留当前 | [29](../issues/29-whole-prompt.md)、[30](../issues/30-stale-prompt.md)、[33](../issues/33-batch-writing.md) | 待完整复验 |
| 53 | 编写期间的人工修改与迟到候选能同时查看 | [30](../issues/30-stale-prompt.md)、[33](../issues/33-batch-writing.md) | 待完整复验 |
| 54 | 批量编写可以先处理成功卡，按实际配置重试其他卡 | [33](../issues/33-batch-writing.md)、[35](../issues/35-intelligent-resume.md) | 待完整复验 |
| 55 | 手动调整镜头视频提示词时知道影响，可取消、保存或撤销 | [22](../issues/22-card-editor.md) | 待完整复验 |
| 56 | 能把有复用价值的表达主动提为本画布的设计 | [32](../issues/32-design-impact.md) | 待完整复验 |
| 57 | 看到展开后的完整提示词、素材及参数并定位超限或失效的引用 | [24](../issues/24-actual-references.md)、[25](../issues/25-participant-references.md)、[26](../issues/26-design-prompt.md)、[31](../issues/31-dynamic-text.md)、[34](../issues/34-prompt-review.md)、[36](../issues/36-single-run.md)、[42](../issues/42-range-preview.md)、[44](../issues/44-entry-parity.md) | 待完整复验 |
| 58 | 按需单独审查提示词或相邻片段，并保留其他有效内容 | [34](../issues/34-prompt-review.md)、[35](../issues/35-intelligent-resume.md) | 有限修正受阻 |
| 59 | 从画布顶部直达生成控制或画布成果，并在同一处切换 | [38](../issues/38-shared-views.md) | 待完整复验 |
| 60 | 没有分镜时直接查看生成卡，有分镜时按场次、镜头和位置展开 | [38](../issues/38-shared-views.md) | 待完整复验 |
| 61 | 清单只显示必要的参考、用途、模型、时长、正文准备及任务情况 | [38](../issues/38-shared-views.md)、[39](../issues/39-waiting.md) | 待完整复验 |
| 62 | 从问题定位画布卡片，修改后可返回原筛选和展开位置 | [39](../issues/39-waiting.md)、[40](../issues/40-filter-selection.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 63 | 能按未生成、上次失败、输入变化、未选片、媒体类型筛选 | [40](../issues/40-filter-selection.md) | 待完整复验 |
| 64 | 按层勾选并知道筛选外还有几张已选卡 | [40](../issues/40-filter-selection.md) | 待完整复验 |
| 65 | 默认只选择当前拍法中可执行且没有成功成果的明确目标 | [41](../issues/41-default-selection.md) | 待完整复验 |
| 66 | 能单独指定重做或另一张尝试卡 | [41](../issues/41-default-selection.md)、[58](../issues/58-retry-result.md)、[93](../issues/93-free-journey.md) | 待完整复验 |
| 67 | 仅对勾选项发起正式预检，能从摘要展开每卡详情 | [42](../issues/42-range-preview.md) | 待完整复验 |
| 68 | 在一次确认前看清模型、运行次数、图片数、视频数与生成总秒数、重做和可知费用 | [42](../issues/42-range-preview.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 69 | 部分受阻时能明确只提交其余就绪项 | [42](../issues/42-range-preview.md)、[43](../issues/43-submit-ready.md) | 待完整复验 |
| 70 | 运行前先保存有效内容，保存失败保留编辑并停止提交 | [36](../issues/36-single-run.md)、[43](../issues/43-submit-ready.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 71 | 提交时只对有实质影响的变化重做核对 | [43](../issues/43-submit-ready.md)、[48](../issues/48-publish-basis.md) | 待完整复验 |
| 72 | 一张卡同一时间只由一次运行占用，不同卡可独立受理 | [37](../issues/37-single-receipt.md)、[43](../issues/43-submit-ready.md)、[45](../issues/45-lost-receipt.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 73 | 区分未提交、已受理、占用、输入过期、等待和待核实 | [37](../issues/37-single-receipt.md)、[43](../issues/43-submit-ready.md)、[45](../issues/45-lost-receipt.md)、[47](../issues/47-unknown-send.md)、[52](../issues/52-run-details.md) | 待完整复验 |
| 74 | 单卡、集中提交和已有助手操作按相同条件运行 | [36](../issues/36-single-run.md)、[37](../issues/37-single-receipt.md)、[44](../issues/44-entry-parity.md)、[93](../issues/93-free-journey.md) | 待完整复验 |
| 75 | 无依赖的镜头按现有资源限制并行或排队 | [37](../issues/37-single-receipt.md)、[43](../issues/43-submit-ready.md)、[45](../issues/45-lost-receipt.md) | 待完整复验 |
| 76 | 文本卡仍能单独运行，图片卡一次可回多图 | [36](../issues/36-single-run.md)、[37](../issues/37-single-receipt.md)、[44](../issues/44-entry-parity.md)、[50](../issues/50-partial-set.md) | 待完整复验 |
| 77 | 集中提交后即使浏览器断开，也可按原请求逐卡查回结果 | [45](../issues/45-lost-receipt.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 78 | 在远端受理情况不明时先查原请求或原任务 | [46](../issues/46-remote-check.md)、[47](../issues/47-unknown-send.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 79 | 无法查回时能看清可能发生的费用并决定等待、停止跟踪或明确另行生成 | [47](../issues/47-unknown-send.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 80 | 已知远端任务在 Worker 重启后继续查询 | [46](../issues/46-remote-check.md)、[49](../issues/49-resume-file.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 81 | 查询、下载、保存或发布失败时优先找回已有成果 | [49](../issues/49-resume-file.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 82 | 能取消一个或多个实际任务，并看清本地和远端各自状态 | [51](../issues/51-cancel-runs.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 83 | 取消后迟到的结果不会改动当前输出和选片 | [51](../issues/51-cancel-runs.md)、[69](../issues/69-independent-results.md)、[89](../issues/89-delete-race.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 84 | 图片与视频发布前都按任务原始输入复核 | [48](../issues/48-publish-basis.md) | 待完整复验 |
| 85 | 依据已变的成功成果仍能按原输入查看、选用或固定引用 | [48](../issues/48-publish-basis.md)、[50](../issues/50-partial-set.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| 86 | 上次完整输出与本次未完整完成的可用单项分别展示 | [50](../issues/50-partial-set.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| 87 | 从任务中心找回本画布跨卡失败、已取消或删卡后的记录 | [52](../issues/52-run-details.md)、[55](../issues/55-retire-history.md)、[90](../issues/90-navigate-back.md) | 待完整复验 |
| 88 | 从卡片历史看原输入、结果和失败详情，能回到具体成果 | [52](../issues/52-run-details.md)、[54](../issues/54-position-history.md)、[55](../issues/55-retire-history.md) | 待完整复验 |
| 89 | 按制作位置看到已有成果、已选用、待承接和验收问题 | [41](../issues/41-default-selection.md)、[53](../issues/53-result-browser.md)、[56](../issues/56-choose-result.md)、[96](../issues/96-handover.md) | 待完整复验 |
| 90 | 只有实际采用的素材和明确的交接条件形成等待 | [39](../issues/39-waiting.md) | 待完整复验 |
| 91 | 等待时能定位上游、改用其他参考或主动将可拍的前段加入本次选择 | [39](../issues/39-waiting.md)、[40](../issues/40-filter-selection.md)、[64](../issues/64-fixed-frame.md) | 待完整复验 |
| 92 | 按计划使用终点先找画面，并可在视频任意有效时点选帧 | [63](../issues/63-extract-media.md)、[64](../issues/64-fixed-frame.md) | 待完整复验 |
| 93 | 分清前段尾帧要求、文件末帧、选取的画面和后段实际首帧 | [63](../issues/63-extract-media.md)、[64](../issues/64-fixed-frame.md)、[65](../issues/65-follow-frame.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 94 | 用选帧、修正图、外部图片或支持的参考视频承接 | [66](../issues/66-handoff-limits.md) | 待完整复验 |
| 95 | 选定的画面默认固定，按需明确改为动态末帧 | [64](../issues/64-fixed-frame.md)、[65](../issues/65-follow-frame.md)、[67](../issues/67-replace-inputs.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| 96 | 承接前看到首帧、主体等用途的互斥及格式、画幅和分辨率限制 | [66](../issues/66-handoff-limits.md) | 待完整复验 |
| 97 | 前段完成只刷新条件和已配置的确定性处理 | [65](../issues/65-follow-frame.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 98 | 能记录实际姿势、持物、位置，或请助手针对指定素材提出候选 | [68](../issues/68-continuity.md) | 待完整复验 |
| 99 | 把剧情要求、当前设计、观察到的结果和后续决定分开查阅 | [68](../issues/68-continuity.md) | 待完整复验 |
| 100 | 对差异可接受、暂缓、改设计或重做，并看清直接受影响的后续位置 | [68](../issues/68-continuity.md) | 待完整复验 |
| 101 | 承接确认后重开仍能查到真实来源、时点和用途 | [64](../issues/64-fixed-frame.md)、[65](../issues/65-follow-frame.md)、[66](../issues/66-handoff-limits.md)、[68](../issues/68-continuity.md) | 待完整复验 |
| 102 | 在画布成果中统一查看视频、图片、音频及全部文件 | [38](../issues/38-shared-views.md)、[53](../issues/53-result-browser.md)、[90](../issues/90-navigate-back.md) | 待完整复验 |
| 103 | 能找到未关联镜头的文件和已删卡成果，也能辨认明确用于制作的外部素材 | [12](../issues/12-external-take.md)、[38](../issues/38-shared-views.md)、[53](../issues/53-result-browser.md) | 待完整复验 |
| 104 | 按同一制作位置汇集多张卡和外部来源的历次尝试 | [54](../issues/54-position-history.md) | 待完整复验 |
| 105 | 生成历史保留受理时的制作归属和具体结果位置 | [11](../issues/11-move-attempt.md)、[37](../issues/37-single-receipt.md)、[48](../issues/48-publish-basis.md)、[54](../issues/54-position-history.md)、[93](../issues/93-free-journey.md) | 待完整复验 |
| 106 | 能对照两张图片或两段视频，查看当时的参数、依据和报告 | [57](../issues/57-compare-results.md) | 待完整复验 |
| 107 | 切换历史只改变试看，明确选用、替换或取消才改变留用成果 | [56](../issues/56-choose-result.md)、[57](../issues/57-compare-results.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| 108 | 每种拍法、每个制作位置分别保留选片 | [13](../issues/13-alternatives.md)、[56](../issues/56-choose-result.md)、[59](../issues/59-switch-take.md) | 待完整复验 |
| 109 | 按用途选具体一张图片，视频留用完整原件 | [56](../issues/56-choose-result.md) | 待完整复验 |
| 110 | 试看备选后再决定是否切换正式拍法 | [59](../issues/59-switch-take.md) | 待完整复验 |
| 111 | 更换选片默认保留后段参考，也可核对后一起更新指定位置 | [56](../issues/56-choose-result.md)、[67](../issues/67-replace-inputs.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| 112 | 能给具体素材写保留理由、问题及后期建议 | [57](../issues/57-compare-results.md) | 待完整复验 |
| 113 | 选旧版时不恢复旧配置，主动复制配置时能核对覆盖范围 | [58](../issues/58-retry-result.md) | 待完整复验 |
| 114 | 「按此结果再生成」说明不能还原的条件并重新预检和授权 | [58](../issues/58-retry-result.md)、[96](../issues/96-handover.md) | 待完整复验 |
| 115 | 调序、拆镜、合镜和删镜前看清选片去向 | [60](../issues/60-remap-segments.md)、[61](../issues/61-edit-shots.md) | 待完整复验 |
| 116 | 文件不可用时仍能辨认原选片，可重试、定位或改选 | [62](../issues/62-missing-file.md) | 待完整复验 |
| 117 | 按当前镜头、场次、指定镜头或全画布预览设计 | [70](../issues/70-design-preview.md) | 待完整复验 |
| 118 | 明确切换实际成果预览，看见预计与实长差异并听到实际声音 | [70](../issues/70-design-preview.md)、[71](../issues/71-play-selections.md) | 待完整复验 |
| 119 | 上一镜、下一镜进入目标镜的首段，镜内单独切段 | [71](../issues/71-play-selections.md)、[72](../issues/72-navigate-playback.md) | 待完整复验 |
| 120 | 切回镜头时默认看已选版，连播只走正式拍法的已选片段 | [71](../issues/71-play-selections.md)、[72](../issues/72-navigate-playback.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 121 | 缺片时保留位置并暂停，即使只有一个版本也让我自己选择 | [71](../issues/71-play-selections.md)、[72](../issues/72-navigate-playback.md) | 待完整复验 |
| 122 | 能临时跳过、换序或试看其他拍法 | [72](../issues/72-navigate-playback.md) | 待完整复验 |
| 123 | 能大图或全屏审看，键盘和触控可播放、暂停、切镜、切段及返回已选 | [73](../issues/73-player-focus.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 124 | 只加载必要媒体并在切镜时停止上一段 | [73](../issues/73-player-focus.md) | 待完整复验 |
| 125 | 后台新增版本时保持当前比较、播放和下载选择 | [57](../issues/57-compare-results.md)、[73](../issues/73-player-focus.md)、[74](../issues/74-originals.md) | 待完整复验 |
| 126 | 从具体成果提取首尾帧、指定画面或音轨并查看来源 | [63](../issues/63-extract-media.md) | 待完整复验 |
| 127 | 按场次、镜头、用途或片段选择原件并可另选备选 | [74](../issues/74-originals.md) | 待完整复验 |
| 128 | 下载前看到重复使用、缺项和文件命名 | [74](../issues/74-originals.md)、[75](../issues/75-production-list.md) | 待完整复验 |
| 129 | 收到未经裁切和转码的文件，并可附制作说明清单 | [74](../issues/74-originals.md)、[75](../issues/75-production-list.md) | 待完整复验 |
| 130 | 导出默认省去原文、提示词、参考和内部配置 | [75](../issues/75-production-list.md) | 待完整复验 |
| 131 | 从成果、镜头或生成卡进入验收准备，在验收卡选择材料并正式发起 | [76](../issues/76-prepare-review.md)、[78](../issues/78-review-inputs.md) | 待完整复验 |
| 132 | 可以从设计中选取要求，自行编辑或请助手整理后采用 | [76](../issues/76-prepare-review.md)、[77](../issues/77-assistant-requirements.md) | 待完整复验 |
| 133 | 分别看到要求覆盖、本次选中材料、检查方式和预计调用 | [76](../issues/76-prepare-review.md)、[77](../issues/77-assistant-requirements.md)、[78](../issues/78-review-inputs.md)、[79](../issues/79-multi-review.md) | 待完整复验 |
| 134 | 能选择当前输入、已发布结果集中的具体成果或直连内容卡 | [78](../issues/78-review-inputs.md)、[80](../issues/80-historical-review.md) | 待完整复验 |
| 135 | 能将选中的历史成果另存为独立内容卡再关联验收 | [80](../issues/80-historical-review.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 136 | 内容卡换料后按新材料检查，仍可追溯历史来源 | [80](../issues/80-historical-review.md) | 待完整复验 |
| 137 | 能单份、逐份、跨材料共同或按顺序检查衔接 | [79](../issues/79-multi-review.md) | 待完整复验 |
| 138 | 材料不全时能补齐或明确取消相关要求 | [79](../issues/79-multi-review.md) | 待完整复验 |
| 139 | 核对产出依据时看到当时真正使用的输入 | [78](../issues/78-review-inputs.md)、[80](../issues/80-historical-review.md)、[81](../issues/81-review-evidence.md) | 待完整复验 |
| 140 | 报告说明证据、限制、可能原因和可选建议 | [81](../issues/81-review-evidence.md)、[82](../issues/82-optional-advice.md) | 待完整复验 |
| 141 | 能忽略建议、继续选片或自行定位修改 | [82](../issues/82-optional-advice.md)、[84](../issues/84-new-review.md) | 待完整复验 |
| 142 | 只把选定问题、证据和建议交给助手 | [83](../issues/83-optimize.md) | 待完整复验 |
| 143 | 助手优化也保护后来编辑的正文、参考和设计 | [83](../issues/83-optimize.md) | 待完整复验 |
| 144 | 建议应用后停止，制作和再次验收需另行发起 | [83](../issues/83-optimize.md)、[84](../issues/84-new-review.md)、[94](../issues/94-chapter-journey.md) | 待完整复验 |
| 145 | 能选择全部或部分要求重新核对当前组合并另出报告 | [84](../issues/84-new-review.md)、[96](../issues/96-handover.md) | 待完整复验 |
| 146 | 从报告能找到相关镜头、输入或成果，来源失效时知道限制 | [76](../issues/76-prepare-review.md)、[81](../issues/81-review-evidence.md)、[82](../issues/82-optional-advice.md)、[84](../issues/84-new-review.md)、[90](../issues/90-navigate-back.md) | 待完整复验 |
| 147 | 制作安排、已选拍法、选片、备注和确认的连续性随画布保存 | [01](../issues/01-free-canvas.md)、[85](../issues/85-save-recovery.md)、[91](../issues/91-reopen.md) | 待完整复验 |
| 148 | 本机重开恢复分类、筛选、视口和镜头，回到正式选择 | [91](../issues/91-reopen.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 149 | 能整体撤销一组配置或引用变更，也能撤销单次选片 | [21](../issues/21-config-review.md)、[29](../issues/29-whole-prompt.md)、[56](../issues/56-choose-result.md)、[59](../issues/59-switch-take.md)、[60](../issues/60-remap-segments.md)、[67](../issues/67-replace-inputs.md)、[91](../issues/91-reopen.md) | 待完整复验 |
| 150 | 保存失败能保留本机编辑，回执迟到时仍保留后写的内容 | [30](../issues/30-stale-prompt.md)、[36](../issues/36-single-run.md)、[85](../issues/85-save-recovery.md)、[86](../issues/86-edit-takeover.md) | 待完整复验 |
| 151 | 能按现有权限查阅、比较和播放 | [87](../issues/87-permissions.md) | 待完整复验 |
| 152 | 接管后原窗口停止写入并保留未提交内容 | [35](../issues/35-intelligent-resume.md)、[85](../issues/85-save-recovery.md)、[86](../issues/86-edit-takeover.md)、[91](../issues/91-reopen.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 153 | 重开或执行中失去访问依据时及时停止受限操作 | [06](../issues/06-borrow-material.md)、[62](../issues/62-missing-file.md)、[87](../issues/87-permissions.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 154 | 选片、内容卡、任务和固定参考各自保护所用文件 | [88](../issues/88-usage-guards.md)、[89](../issues/89-delete-race.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 155 | 删卡、删镜、删画布与删除文件分别核对 | [61](../issues/61-edit-shots.md)、[88](../issues/88-usage-guards.md)、[89](../issues/89-delete-race.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| 156 | 从任务、问题或成果精确返回相关目标 | [52](../issues/52-run-details.md)、[55](../issues/55-retire-history.md)、[90](../issues/90-navigate-back.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 157 | 在其他工作中收到后台结果时不丢输入、焦点和阅读位置 | [73](../issues/73-player-focus.md)、[90](../issues/90-navigate-back.md)、[91](../issues/91-reopen.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 158 | 能全屏切换详情、查看长提示词和差异并完成确认 | [95](../issues/95-layout.md) | 待完整复验 |
| 159 | 能看清焦点、完整原因与操作结果 | [73](../issues/73-player-focus.md)、[95](../issues/95-layout.md) | 待完整复验 |
| 160 | 同一试拍可以在没有拍摄方案的情况下重开和复核 | [93](../issues/93-free-journey.md)、[94](../issues/94-chapter-journey.md)、[96](../issues/96-handover.md) | 两条旅程样本通过 |

## 场景反查

入口和预期沿用[规格](../spec.md)同号场景。结论针对整行预期，分项实际与偏差按票号回查。

| 场景 | 入口 | 票号 | 结论 |
|---|---|---|---|
| A-01 | 无项目从一级入口建自由画布，直接手输一张生成卡并重开 | [01](../issues/01-free-canvas.md)、[36](../issues/36-single-run.md) | 待完整复验 |
| A-02 | 未分析、未建剧本的章节直接创建 A，补一镜后从章节名称、画布入口分别返回 | [02](../issues/02-chapter-canvas.md)、[04](../issues/04-manual-shot.md) | 待完整复验 |
| A-03 | 在 A 通过助手补镜，另给去向含糊的请求，再明确希望新建方案 | [05](../issues/05-assistant-intent.md) | 待完整复验 |
| A-04 | 选指定试拍素材作参考，再从无权目标尝试使用 | [06](../issues/06-borrow-material.md)、[87](../issues/87-permissions.md) | 跨项目受阻 |
| A-05 | 打开已独立保留且部分来源失效的章节样本 | [03](../issues/03-retained-canvas.md) | 待完整复验 |
| A-06 | 只做局部摄影要求，再访问确需正式剧本的操作 | [07](../issues/07-design-scope.md) | 待完整复验 |
| B-01 | 无场次镜头与有场次镜头分别展开概览、专业、参与对象和片段 | [04](../issues/04-manual-shot.md)、[07](../issues/07-design-scope.md)、[09](../issues/09-positions.md) | 待完整复验 |
| B-02 | 两镜用共同光线，一镜设例外，修改共同要求后改回 | [07](../issues/07-design-scope.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| B-03 | 同一摄影文字一处作编写依据，一处作明确动态引用 | [31](../issues/31-dynamic-text.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| B-04 | 同一身份两种造型同场，背影指定正面照，另有只在对白中出现的人 | [08](../issues/08-participants.md)、[25](../issues/25-participant-references.md)、[44](../issues/44-entry-parity.md) | 待完整复验 |
| B-05 | 保留一镜跨场动作，同用途建两张卡，再放入外部视频 | [09](../issues/09-positions.md)、[10](../issues/10-link-attempts.md)、[12](../issues/12-external-take.md) | 待完整复验 |
| B-06 | 两段连续动作设置替代整镜的拍法，另试部分重叠或嵌套替代 | [13](../issues/13-alternatives.md) | 待完整复验 |
| B-07 | 设本镜例外、保留当前表达、暂缓另一处，随后仅改卡名 | [32](../issues/32-design-impact.md) | 待完整复验 |
| C-01 | 分别提供明确模型、仅默认模型、无模型，选择只规划或规划并创建 | [14](../issues/14-manual-plan.md)、[18](../issues/18-create-cards.md)、[23](../issues/23-shot-action.md) | 待完整复验 |
| C-02 | 林渡进工厂走廊，第三声敲击第七秒结束，后段停顿才转身。模型仅支持五秒和八秒 | [15](../issues/15-segment-joins.md)、[16](../issues/16-smart-plan.md) | 待完整复验 |
| C-03 | 手定接点，拆合、调时和交接，局部换模后请求智能重排一段 | [15](../issues/15-segment-joins.md)、[16](../issues/16-smart-plan.md)、[17](../issues/17-replan-models.md) | 待完整复验 |
| C-04 | 对已知配置改变可用时长、画幅、声音或参考能力，另只更换接入 | [14](../issues/14-manual-plan.md)、[17](../issues/17-replan-models.md) | 待完整复验 |
| C-05 | 混合起始图、两段视频、已指定实拍、黑场说明，连续创建补齐并重开 | [09](../issues/09-positions.md)、[18](../issues/18-create-cards.md)、[19](../issues/19-fill-place.md) | 待完整复验 |
| C-06 | 拖线后从详情重复关联，转移、解除、重开并再次补齐 | [10](../issues/10-link-attempts.md)、[11](../issues/11-move-attempt.md)、[19](../issues/19-fill-place.md) | 待完整复验 |
| C-07 | 在已有手工分组、堆叠、试验卡和密集区域旁建卡 | [19](../issues/19-fill-place.md) | 待完整复验 |
| C-08 | 一组卡含未改、仅改正文、改回原配置、手改模型和额外尝试 | [20](../issues/20-update-cards.md)、[21](../issues/21-config-review.md) | 待完整复验 |
| C-09 | 重新分段导致两处对应不明，另增一个明确位置，预览并应用再撤销 | [21](../issues/21-config-review.md)、[60](../issues/60-remap-segments.md) | 待完整复验 |
| C-10 | 规划并建卡后一起编写，一张配置待定、一张失败、一张成功 | [33](../issues/33-batch-writing.md) | 待完整复验 |
| D-01 | 从无卡、单卡、多卡的镜头快捷入口及生成卡进入，切换编辑、取消与预览 | [22](../issues/22-card-editor.md)、[23](../issues/23-shot-action.md)、[95](../issues/95-layout.md) | 待完整复验 |
| D-02 | 同批已核定起始图、终态、连续段及备选分别按设计与智能编写 | [26](../issues/26-design-prompt.md)、[28](../issues/28-smart-prompt.md) | 待完整复验 |
| D-03 | 无镜头直接给建议智能编写，有设计时只指定一张用智能方式，再技术重试 | [27](../issues/27-free-prompt.md)、[28](../issues/28-smart-prompt.md)、[33](../issues/33-batch-writing.md) | 待完整复验 |
| D-04 | 手改动态文字位置，重排候选，改变显示代号，再使来源不可用 | [24](../issues/24-actual-references.md)、[31](../issues/31-dynamic-text.md) | 待完整复验 |
| D-05 | 明确指定图与默认图不同，再试同名歧义、主体与首帧冲突、后段未选图 | [24](../issues/24-actual-references.md)、[25](../issues/25-participant-references.md)、[26](../issues/26-design-prompt.md) | 待完整复验 |
| D-06 | 空白首次唯一结果、多候选、编写时手写正文、已有规则稿与人工稿分别更新 | [27](../issues/27-free-prompt.md)、[28](../issues/28-smart-prompt.md)、[29](../issues/29-whole-prompt.md)、[30](../issues/30-stale-prompt.md) | 待完整复验 |
| D-07 | 成批更新中修改一处有效设计及一张参考，另一卡只移动 | [30](../issues/30-stale-prompt.md)、[33](../issues/33-batch-writing.md) | 待完整复验 |
| D-08 | 长正文展开后超限，规则无法处理，再主动审查相邻段的重复和声音断裂 | [26](../issues/26-design-prompt.md)、[31](../issues/31-dynamic-text.md)、[34](../issues/34-prompt-review.md) | 相邻审查部分通过，超限待验 |
| D-09 | 智能修正同一问题无进展，另一次提供新依据，独立项已成功 | [34](../issues/34-prompt-review.md) | 有限修正受阻 |
| D-10 | 从镜头视频首次手改，输入中尝试运行，另将一句提为共同设计 | [22](../issues/22-card-editor.md)、[32](../issues/32-design-impact.md) | 待完整复验 |
| E-01 | 分别在纯生成卡画布和多镜画布打开两个视图并切换 | [38](../issues/38-shared-views.md) | 待完整复验 |
| E-02 | 从等待素材项查看直接前置，定位分组内卡片修改后返回 | [39](../issues/39-waiting.md)、[40](../issues/40-filter-selection.md)、[95](../issues/95-layout.md) | 待完整复验 |
| E-03 | 按类型、等待、失败、输入变化、未选片筛选，跨层勾选、取消和换筛选 | [40](../issues/40-filter-selection.md) | 待完整复验 |
| E-04 | 父级含当前就绪、额外尝试、备选、已有成果、外部已满足和目标不明位置 | [41](../issues/41-default-selection.md) | 待完整复验 |
| E-05 | 一次选择一张三图卡、一张八秒卡和一张待承接五秒卡 | [42](../issues/42-range-preview.md)、[43](../issues/43-submit-ready.md) | 待完整复验 |
| E-06 | 预检后改名或移动，另改实际参考、模型或授权范围 | [42](../issues/42-range-preview.md)、[43](../issues/43-submit-ready.md) | 待完整复验 |
| E-07 | 同一输入从单卡、集中范围及已有助手入口分别明确发起 | [36](../issues/36-single-run.md)、[37](../issues/37-single-receipt.md)、[44](../issues/44-entry-parity.md) | 待完整复验 |
| E-08 | 两卡共享参考，重复提交一张并让其他卡超过并发限制 | [37](../issues/37-single-receipt.md)、[43](../issues/43-submit-ready.md)、[45](../issues/45-lost-receipt.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-01 | 正式保存失败，再分别丢失保存和集中受理回执 | [36](../issues/36-single-run.md)、[45](../issues/45-lost-receipt.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-02 | Worker 在确认未发前重启，另在供应商受理后响应中断 | [46](../issues/46-remote-check.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-03 | 供应商受理不明且不支持查回，分别等待、停止跟踪、明确另做 | [47](../issues/47-unknown-send.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-04 | 轮询、下载、保存、发布依次注入单点故障并重启 | [49](../issues/49-resume-file.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-05 | 对多项分别取消，返回已取消、取消中、远端未知及迟到成功 | [51](../issues/51-cancel-runs.md)、[69](../issues/69-independent-results.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| F-06 | 图片和视频在途时只移动、改名、改变未进入输入的设计或将输入改回原值 | [48](../issues/48-publish-basis.md) | 待完整复验 |
| F-07 | 图片和视频在途时分别改变展开正文、素材、参考用途顺序、模型或参数 | [48](../issues/48-publish-basis.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| F-08 | 多图任务只保存部分，另有损坏项和上一次完整输出 | [50](../issues/50-partial-set.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| F-09 | 查找已删卡、失败、无成果、已取消和处理中任务，切换历史及任务中心 | [52](../issues/52-run-details.md)、[55](../issues/55-retire-history.md) | 待完整复验 |
| F-10 | 智能任务待答或达限后重开、接管、重放并明确追加 | [35](../issues/35-intelligent-resume.md)、[92](../issues/92-public-replay.md) | 待答部分通过，触限接管未验 |
| G-01 | 仅相邻、有候选连接、同人物、明确采用未就绪素材四种关系并列 | [39](../issues/39-waiting.md)、[40](../issues/40-filter-selection.md) | 待完整复验 |
| G-02 | 走廊前段第七秒和文件末帧使用不同帧标记，从成果选第七秒后返回 | [63](../issues/63-extract-media.md)、[64](../issues/64-fixed-frame.md) | 待完整复验 |
| G-03 | 相同上游一处固定取帧、一处明确动态末帧，随后重拍前段 | [65](../issues/65-follow-frame.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| G-04 | 分别选外部图、修正图、参考视频、未决定素材，补齐后主动提交 | [66](../issues/66-handoff-limits.md) | 选择与提交全链未验 |
| G-05 | 异模交接出现尺寸、画幅、首帧与主体互斥或裁切冲突 | [66](../issues/66-handoff-limits.md) | 待完整复验 |
| G-06 | 手记持物，再请助手观察指定图，确认一项并调整本镜安排 | [68](../issues/68-continuity.md) | 待完整复验 |
| G-07 | 后段已受理后上游再次发布，重开并查看后段原输入和当前引用 | [65](../issues/65-follow-frame.md) | 待完整复验 |
| H-01 | 两卡同位置，多图结果、外部实拍、仅供参考的上传及未关联生成混合 | [12](../issues/12-external-take.md)、[53](../issues/53-result-browser.md)、[54](../issues/54-position-history.md)、[56](../issues/56-choose-result.md) | 待完整复验 |
| H-02 | 同一位置生成四次，选第二次，固定第三次选帧，第四次发布，试看第一次，再生成第五次 | [57](../issues/57-compare-results.md)、[69](../issues/69-independent-results.md) | 待完整复验 |
| H-03 | 并排两图、切换两段视频、写备注，转移并删除来源卡 | [11](../issues/11-move-attempt.md)、[54](../issues/54-position-history.md)、[57](../issues/57-compare-results.md) | 待完整复验 |
| H-04 | 多位置共用一个文件，替换或取消一处，撤销再重做 | [56](../issues/56-choose-result.md)、[67](../issues/67-replace-inputs.md) | 待完整复验 |
| H-05 | 选择同时更新两处下游中的一处，核对后整体应用再撤销 | [67](../issues/67-replace-inputs.md) | 待完整复验 |
| H-06 | 当前和备选分别选片，临时试看、切换正式拍法再切回 | [13](../issues/13-alternatives.md)、[56](../issues/56-choose-result.md)、[59](../issues/59-switch-take.md)、[71](../issues/71-play-selections.md) | 待完整复验 |
| H-07 | 已选镜头调序、拆合，再删除镜头，另使一份原件不可读 | [61](../issues/61-edit-shots.md)、[62](../issues/62-missing-file.md) | 待完整复验 |
| H-08 | 选用历史后主动复制部分参数，再按此结果重新生成，令一份原参考失效 | [58](../issues/58-retry-result.md) | 待完整复验 |
| I-01 | 从卡、任务、报告定位视频、图片、提取音轨及外部音频，另开无镜画布 | [38](../issues/38-shared-views.md)、[53](../issues/53-result-browser.md)、[90](../issues/90-navigate-back.md) | 待完整复验 |
| I-02 | 选当前镜、整场、指定范围及全画布，切换设计与实际素材 | [70](../issues/70-design-preview.md)、[71](../issues/71-play-selections.md) | 待完整复验 |
| I-03 | 本镜两段已选和一个备选，下一镜只选第二段，再下一镜仅一份未选成果 | [71](../issues/71-play-selections.md)、[72](../issues/72-navigate-playback.md) | 待完整复验 |
| I-04 | 暂停或播放时手动切镜，镜内切段，试看历史再返回，临时换序 | [72](../issues/72-navigate-playback.md) | 待完整复验 |
| I-05 | 全屏按键操作、切回文本输入、快速连切与关闭，后台同时发布新结果 | [73](../issues/73-player-focus.md)、[74](../issues/74-originals.md)、[95](../issues/95-layout.md) | 待完整复验 |
| I-06 | 从历史提取首尾帧、指定帧及音轨，查看画布成果与使用位置 | [63](../issues/63-extract-media.md) | 待完整复验 |
| I-07 | 下载跨镜原件、同文件多用、备选及缺项，附制作说明 | [74](../issues/74-originals.md)、[75](../issues/75-production-list.md) | 待完整复验 |
| J-01 | 从镜头、生成卡和已选成果准备验收，选择设计要求后再改设计、增一张卡 | [76](../issues/76-prepare-review.md)、[77](../issues/77-assistant-requirements.md)、[78](../issues/78-review-inputs.md) | 待完整复验 |
| J-02 | 混合生成卡当前输入、已发布多图和内容卡，分别做单份、逐份及跨材料要求 | [78](../issues/78-review-inputs.md)、[79](../issues/79-multi-review.md) | 待完整复验 |
| J-03 | 按镜头检查两段衔接与第三声敲击，另有备选，调整顺序后确认 | [79](../issues/79-multi-review.md) | 待完整复验 |
| J-04 | 预览、比较、下载、选用第二次成果，当前为第五次。主动另存第二次并关联验收 | [80](../issues/80-historical-review.md) | 待完整复验 |
| J-05 | 内容卡换料后再验，另对已改正文的生成卡旧输出核对依据 | [78](../issues/78-review-inputs.md)、[80](../issues/80-historical-review.md)、[81](../issues/81-review-evidence.md) | 待完整复验 |
| J-06 | 未提供声音观察能力，画面只见转交眼镜，另用具备声画观察能力的样本核对过早转身 | [81](../issues/81-review-evidence.md) | 待完整复验 |
| J-07 | 验收未通过后分别关闭、忽略、照常选片和定位手改 | [82](../issues/82-optional-advice.md)、[84](../issues/84-new-review.md) | 待完整复验 |
| J-08 | 报告后手改提示词，择一问题请助手优化，选取目标后核对、应用、撤销及重做 | [83](../issues/83-optimize.md) | 待完整复验 |
| J-09 | 另行授权重做，调整多份材料后只复用部分要求再次验收 | [84](../issues/84-new-review.md) | 待完整复验 |
| K-01 | 选片、切拍法、写备注、确认连续性和承接，同机及异机重开 | [91](../issues/91-reopen.md)、[95](../issues/95-layout.md) | 待完整复验 |
| K-02 | 保存中继续输入，暂存失败、正式保存回执迟到、重开遇到冲突 | [85](../issues/85-save-recovery.md) | 待完整复验 |
| K-03 | 两窗竞争接管，跨设备改同一选片，原窗仍有编辑和在途任务 | [86](../issues/86-edit-takeover.md)、[91](../issues/91-reopen.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| K-04 | 只读访问、跨租户访问、项目撤权、自由画布引用丢失最后有效依据 | [87](../issues/87-permissions.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| K-05 | 一文件被两处选片、当前输出、固定参考、动态来源、内容卡与任务使用，解除一处或删卡 | [88](../issues/88-usage-guards.md)、[89](../issues/89-delete-race.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| K-06 | 删除核对期间新增引用、任务或未知回执，终态后按允许范围处理，再返回迟到结果 | [89](../issues/89-delete-race.md)、[92](../issues/92-public-replay.md) | 待完整复验 |
| K-07 | 从任务和报告定位筛选外、重名、已改名、失权、已删目标，沿原入口返回 | [90](../issues/90-navigate-back.md)、[95](../issues/95-layout.md) | 待完整复验 |
| K-08 | 独立章节画布从空白补走廊镜头，经规划、建卡、两种编写、集中试拍前段及图片、人工承接、单卡后段、选片连播、历史另存验收、优化和原件交接后重开 | [94](../issues/94-chapter-journey.md)、[96](../issues/96-handover.md) | 94 样本通过 |
| K-09 | 从自由画布直接单卡试做，后补镜、关联旧卡并使用外部素材，再集中重做、预览与重开 | [01](../issues/01-free-canvas.md)、[93](../issues/93-free-journey.md)、[96](../issues/96-handover.md) | 93 样本通过 |

### 06 后续补证

[06 的 A-04 复核](../issues/06-borrow-material.md)区分已获权双项目按 ID 引用与新增临时跨项目授权。前者公开 API 已验证，后者未实施，A-04 未要求为无权方授予访问资格。自由画布失权后编译拒绝已验证，仍保留 Worker 外发、真实浏览器与 MySQL 缺口。
