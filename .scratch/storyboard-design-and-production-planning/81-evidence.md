# 81 逐项回查

基于 06fbcc431。下列行号对应该版本的原票和规格，本票五项对应追加记录。所有关联均按原票声明，不能把某票的局部成功分摊给它关联的全部故事和场景。每项链接指向期望与原实测段落，合并记录按组读取，连同原票后续追加处的首败、修复、复验及限制一并保留。缺单独记录的步骤视为缺证。未重新验证所有历史样本在本版仍成立，故同版仅列部分证据。没有运行记录的条件不计入通过数。

## 证据分组

- V1 见 30.3 的次数、顺序、发声、重现、交接和人工约束，以及 32～34 无模型制作。规则单独识别时长和承担镜缺失 2/2，不能外推语义。
- 受控 V2 见 30。初稿正确及允许重现 2/12，十处偏差，第二镜应留 11 实留 11。合并审查命中占已报 9/10、应报 9/10，误报无声回放，漏换手。授权修正三例，解决 2/3，仍存 1，新增阻断 1，采用 1/3，相邻镜 3/3，阻断保留原稿 2/2。停止不计修复。
- 61 浏览器同批图片、前后段。规则 3/3 可编辑，长度 20/159/114，三声、停顿、后段转身和对白保留。智能回放 7/7/7，缺动作、承接和对白。规则、智能、混合实收 0/6/4，工具 0/3/2，墙钟约 136/4039/3033 毫秒，含等待。返工细目见 61.2。另组 V2 双人图语义符合脚本 1/2，命中 1/1，修正 1/1，零残留和新增，图1、合照与两份引用均留。真实语义、费用未验证，未观测用量未知。
- 真实浏览器 77、78 按表逐组重开。70 双窗仅所列交错。隔离 MySQL 见 47、70～76，按各票分开看文件、接管、撤权、重放、唤醒、迟到、额度和结构变化。75 同批换请求号曾放行，修后 409，动态增组余量组合缺证。76 仅样本，未把其他 SQLite 结果归入 MySQL。
- S08 见 79。两稿各一场六项，仅首项走手写、五秒直配、规则、重开，余五项未进入规划。导演、美术、摄影各一，声音六项，完整应留/实留 9/9，受限 8/8，第六项缺听闻事件及声音，不计有效，无跨场例外。未扩大 70.3。准备各分类、身份、指代一次，事实 2/3 次，导演各两次文本和一次工具。手写、规划、规则、恢复无新增导演及分析。另建夜景编写、审查、修正含复查 4/4/3 次，解决 1、余 5、新增 0。三方案累计视频 POST 0，其他媒体提交 0，覆盖上述各段。独立正控初始 409 未达，改自由视频卡后发现计数缺失，前移计数后实收 1 次受控拒绝。无媒体产出。
- S05b 见 41，双来源受阻。80 仅未交付交接。复建用无项目 .env 的独立树、锁定依赖、空闲回环端口、临时库与文件目录、本机受控提供方。按原票 Comments 的命令和授权逐项重放，79 先运行 planVideoControl.mjs 后分库复建。不得使用项目库或真实凭据。原临时截图和库的存在性未验证。

## 条件与前置

每票标题列出全部直接前置，链接到该前置的条件。未列前置的三个起点不计边。实测列仅摘首句或定位，短句不代替完整结论。原票中失败后有复验时保留两者，未标注首败或重试时不推定成功。

<a id="t01"></a>
### 01 双入口与分镜范围 · 前置 无

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [01.1](issues/01-entry-scope.md#L15) 分别从章节「画布」和剧本快捷入口进入无方案、已有方案、仅有独立画布的章节。按需先保存，失败留在原处并保留输入，普通保存不跳转。 | `node front/tests/chapterScriptBasis.browser.mjs` 章 04547b3a、独立画布 2261ebe1、方案 b13c8492。保存失败原处保留输入，独立画布不计作方案，普通保存不跳转，快捷入口按有无方案进入准备或列表，旧方案与试拍互不覆盖 [L26](issues/01-entry-scope.md#L26) |
| [01.2](issues/01-entry-scope.md#L16) 核对当前正式剧本及允许沿用的旧稿。确认过的空身份清单有效，缺失、提取失败或未确认时定位到该稿对应的补充入口，不借用新稿确认。 | `node front/tests/shootingPreparation.browser.mjs` 章 fb7c0cf2 提取失败、身份 missing，返回故事理解。章 eaae6eb7 身份 confirmed 且为空，可准备空镜 [L29](issues/01-entry-scope.md#L29) [补验更正](issues/01-entry-scope.md#L32) |
| [01.3](issues/01-entry-scope.md#L17) 二十场中选第 1、3、5、8 场，预览复用项、缺项、等待、人工决定、模型及预计范围，能区分查阅第 2 场与批准改动第 2 场。 | `node front/tests/shootingHandoff.browser.mjs` 章 0c2f3857、方案 3c0e4a33 修订 5。二十场选工作 1、3、5、8，仅查阅 2，拟生成 1、5，拟交付 1、3 [L27](issues/01-entry-scope.md#L27) |
| [01.4](issues/01-entry-scope.md#L18) 打开、筛选、勾选和查看费用不创建分镜任务、不替换成果。有明确任务或问题目标时进入对应方案，缺少生成条件仍能看已有内容。 | `node front/tests/shootingTeam.browser.mjs --navigation` 章 5e4db438、方案 3788a074、任务 52c5a1a0 与 e77604f7。授权专业协作后从任务历史定位到第 2 场并刷新，在 375 宽定位摄影，返回保留筛选 [L30](issues/01-entry-scope.md#L30) |

<a id="t02"></a>
### 02 手写一镜并重开 · 前置 无

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [02.1](issues/02-manual-shot.md#L15) 从已有文字方案选择剧本位置，写入观众应看到、听到或感受到的内容，保存本镜画面、声音、拍法与预计时长。 | 在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/agent_validation/test_shooting_dependencies.py -q`。正式条目 dawn 只含清晨空厂与远声 [L26](issues/02-manual-shot.md#L26) |
| [02.2](issues/02-manual-shot.md#L16) 用清晨工厂空镜和远处汽笛演示无参与者、演员、参考图或视频模型也可保存，不虚构人物或事件。 | 在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/agent_validation/test_shooting_dependencies.py -q`。正式条目 dawn 只含清晨空厂与远声 [L26](issues/02-manual-shot.md#L26) |
| [02.3](issues/02-manual-shot.md#L17) 关闭重开和另一获准会话重读均显示同一镜头、实际剧本依据、人工内容与先前专业设计，未提交的输入不冒充正式结果。 | 在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs`。修后章 6a63c846、方案 6a816879、镜头 8e8459e9，修订 2。未验证真实语义或费用 [L27](issues/02-manual-shot.md#L27) |
| [02.4](issues/02-manual-shot.md#L18) 手写、查看和保存不自动审查或调用模型，不产生制作片段、模型提示词或占位画布。 | 在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs`。修后章 6a63c846、方案 6a816879、镜头 8e8459e9，修订 2。未验证真实语义或费用 [L27](issues/02-manual-shot.md#L27) |

<a id="t03"></a>
### 03 选模与仅做设计 · 前置 无

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [03.1](issues/03-target-video-model.md#L15) 首次实际建方案时分别验证可用默认、明确选择与仅做设计。分场改选只改变目标场次，重开沿用已保存选择。 | 首次 API 重读缺 video_models，补写后曾把私有记录当成导演决定，合入 02 私有字段过滤解决。首次显式提交 422，补充公开契约后通过 [L26](issues/03-target-video-model.md#L26) |
| [03.2](issues/03-target-video-model.md#L16) 区分规划所需的能力与视频调用资格。缺凭据或提供方停用不抹去仍有效的已有能力，停用项不供新选。 | 停用后新选首次错误返回 200，改为只在新选时核验提供方启用状态。缺时长首个 Vidu 样本有全局时长，换用确无全局时长的合成配置 [L27](issues/03-target-video-model.md#L27) |
| [03.3](issues/03-target-video-model.md#L17) 能力读取失败保留原选择。模型删除、类别不符或缺必要时长时说明具体限制，可换模或退回仅设计。 | 停用后新选首次错误返回 200，改为只在新选时核验提供方启用状态。缺时长首个 Vidu 样本有全局时长，换用确无全局时长的合成配置 [L27](issues/03-target-video-model.md#L27) |
| [03.4](issues/03-target-video-model.md#L18) 无视频模型可保留预计时长、动作阶段与承接要求，之后能补选模型。查看能力、保存选择和恢复均不请求生成视频。 | 02 合入前 add_shot 返回 422。合入后无默认模型创建、保存 7 秒镜头、第二场补选模型、保存导演决定并重读，镜头和各场决定均保留。未验证真实语义、媒体服务与实际费用 [L28](issues/03-target-video-model.md#L28) |

<a id="t04"></a>
### 04 镜头增删、移动与编号 · 前置 [02](#t02)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [04.1](issues/04-shot-order.md#L13) 新增、插入、编辑和移动镜头后按呈现顺序重编号，原稿镜号、剧本出处与已有引用始终指向同一镜头。 | 在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/directing/test_plan_video.py -q`。初次沙箱禁止监听回环，经批准重跑 [L24](issues/04-shot-order.md#L24) |
| [04.2](issues/04-shot-order.md#L14) 分别修改预计时长和明确时限，显示调整结果及冲突，不因重新估时覆盖人工限定。 | 在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs`，Node 24.22.1、Chrome、独立 SQLite 和媒体目录，端口 37104、38104。首轮客户端生成触发热重载，稳定复跑仍未能从列表重开。未验证真实语义、费用或全阶段视频正向对照 [L25](issues/04-shot-order.md#L25) [L26](issues/04-shot-order.md#L26) |
| [04.3](issues/04-shot-order.md#L15) 删除前列明实际关联和影响，取消保留原内容。确定删除后重开，其他镜头及其来源没有被删镜的新编号误接。 | 在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs`，Node 24.22.1、Chrome、独立 SQLite 和媒体目录，端口 37104、38104。首轮客户端生成触发热重载，稳定复跑仍未能从列表重开。未验证真实语义、费用或全阶段视频正向对照 [L25](issues/04-shot-order.md#L25) |
| [04.4](issues/04-shot-order.md#L16) 用相同方案连续调序再改文字，核对独立重读的现序、拍摄顺序和人工内容，手动操作无自动模型调用。 | 在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/directing/test_plan_video.py -q`。初次沙箱禁止监听回环，经批准重跑 [L24](issues/04-shot-order.md#L24) |

<a id="t05"></a>
### 05 镜头适用设计与例外 · 前置 [02](#t02)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [05.1](issues/05-effective-design.md#L13) 用夜入工厂样本从镜头查到适用的导演目标、空间、服装、道具、机位、运镜、光色、表演、剪辑及声音要求，能返回共同设计。 | 在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/directing/test_plan_video.py -q`。14 项通过 [L24](issues/05-effective-design.md#L24) |
| [05.2](issues/05-effective-design.md#L14) 逐项区分本镜落实、他镜承担、留待制作、已确认例外和冲突，敲击时点及遮挡要求能定位到实际承担处。 | 同一测试区分三次敲击，以第三次落点指定另一镜承担。改为留待制作、恢复、调序、删除该镜后，引用先待核对再恢复，调序仍按 UUID，删除后待核对。只验证到镜头与要求，H-02 后续制作位置和正文保留待联验 [L25](issues/05-effective-design.md#L25) |
| [05.3](issues/05-effective-design.md#L15) 只在当前镜头调整拍法或设例外，另一镜头和共同要求保持原值。共同方向冲突可转回所属设计核对。 | Node 24.22.1 和 Chrome 从根目录执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --design`，37105、38105。章 3a7bd65b、方案 16e8f2da、镜头 0ef39133，修订 3 [L26](issues/05-effective-design.md#L26) |
| [05.4](issues/05-effective-design.md#L16) 共同设计变化、取消或改回原值后重读，仅标记实际生效内容改变的位置，不为查看另生成逐镜摘要。 | 同一测试区分三次敲击，以第三次落点指定另一镜承担。改为留待制作、恢复、调序、删除该镜后，引用先待核对再恢复，调序仍按 UUID，删除后待核对。只验证到镜头与要求，H-02 后续制作位置和正文保留待联验 [L25](issues/05-effective-design.md#L25) |

<a id="t06"></a>
### 06 逐人动作与交接 · 前置 [02](#t02)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [06.1](issues/06-participant-actions.md#L13) 同场两位林渡分别有局部称呼、出入时段、位置、视线、持物和动作，重开不按同名或同身份合并。 | 公开 PUT 首败 422，未支持 players。补后对照遗漏默认空声音，且建方案本身改变待交付计数，已显式填空声音并在建方案后取章节快照 [L24](issues/06-participant-actions.md#L24) |
| [06.2](issues/06-participant-actions.md#L14) 将递表、接住、观看分三镜呈现，核对前后持有者、左右手和交接时点，交接恰好一次。 | 交接首次 422，支持后重复登记仍获 200，已对相同剧本条目、同一对递接参与者及同物品描述拦截。递表、接住、观看三镜只在第二镜第二秒登记右手到左手，换拍法省略调度也保留。仅查明确输入，未验证跨条目同义描述或不同物品同名的语义 [L25](issues/06-participant-actions.md#L25) |
| [06.3](issues/06-participant-actions.md#L15) 工程师的眼镜经林渡转交，阿旧误解归属。分别核对所有权、转交、持有、人物认知和观众所知，不新增所有权事实。 | 第四镜工程师仅被提及，林渡转交，阿旧误认，观众只见转交。保存后章节读取与建方案后快照一致 [L26](issues/06-participant-actions.md#L26) |
| [06.4](issues/06-participant-actions.md#L16) 仅被提及的人不自动出镜，空镜可无人。改变本镜调度不改章节身份、剧情事实或原文。 | 第四镜工程师仅被提及，林渡转交，阿旧误认，观众只见转交。保存后章节读取与建方案后快照一致 [L26](issues/06-participant-actions.md#L26) |

<a id="t07"></a>
### 07 跨镜对白与声画时长 · 前置 [04](#t04)、[06](#t06)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [07.1](issues/07-dialogue-coverage.md#L13) 让一句受保护对白从说话人切到听者反应再切到环境，核对发声者、逐字内容及各镜承担范围，全句只发声一次。 | 首次本地回环端口权限不足，授权后公开 PUT 首败 422 不接受 beats。修后正式条目 line 的发声者按 speaker 职责取林渡，三镜分别引用从一开始且包含首尾的第 1～2、3～4、5～6 个 Unicode 码点 [L24](issues/07-dialogue-coverage.md#L24) |
| [07.2](issues/07-dialogue-coverage.md#L14) 加入黑场、画外音、声音先行及纯声音片段，画面更换不截断声音，镜外动作与画内动作可区分。 | S02a 无模型沿用正式方案公开接口，首次镜外动作和画外音 422。修后黑场、镜外动作和旁白同时开始，画内动作晚一秒，第二秒起停三秒，最晚结束为 5 秒，与手填预计 4、上限 4.5 分列并提示冲突 [L25](issues/07-dialogue-coverage.md#L25) |
| [07.3](issues/07-dialogue-coverage.md#L15) 给出动作、停顿和并行声画的核定时间，按重叠关系估时，明确总时长和局部停顿与预计值分别保留。 | S02a 无模型沿用正式方案公开接口，首次镜外动作和画外音 422。修后黑场、镜外动作和旁白同时开始，画内动作晚一秒，第二秒起停三秒，最晚结束为 5 秒，与手填预计 4、上限 4.5 分列并提示冲突 [L25](issues/07-dialogue-coverage.md#L25) |
| [07.4](issues/07-dialogue-coverage.md#L16) 调整镜头顺序或时长再重开，能定位断句、错序及不可满足的时限，未调整的声音和对白不被自动改写。 | 调序最初返回空问题。现按呈现顺序检查同一条目的字位与实际起止，交换后两镜提示断句与重复或错序，调整首镜预计时长会提示下镜时间不连续，未改写其他镜头 [L26](issues/07-dialogue-coverage.md#L26) |

<a id="t08"></a>
### 08 跨场长镜与交叉呈现 · 前置 [04](#t04)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [08.1](issues/08-cross-scene-shot.md#L13) 一镜连续穿过两个剧本场次，保留整体意图、各场实际声画范围及交接处，场界不强制另起一镜。 | 在 backend 执行 `uv run --frozen pytest --noconftest tests/agent_validation/test_plan_shots.py -k without_model -q`（实跑锁定环境 .venv/bin/python -m pytest），2 项通过。首败为新增范围 422，修后多出未选条目仍获 200，再修后范围多项、漏项和空白均 422，失败后重读未变 [L24](issues/08-cross-scene-shot.md#L24) [L25](issues/08-cross-scene-shot.md#L25) |
| [08.2](issues/08-cross-scene-shot.md#L14) 用交叉叙事、回忆及转场关联不相邻剧本位置，从镜头能查各出处，从同一剧本位置能找多镜。 | 在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planCrossScene.browser.mjs`，Chrome、Node 24.22.1、独立 SQLite、媒体目录、37108 和 38108。首败为无追加剧本位置，修后一次合入热重载中断，稳定重跑章 a39f3948、方案 8ae6f724、修订 4 [L25](issues/08-cross-scene-shot.md#L25) |
| [08.3](issues/08-cross-scene-shot.md#L15) 调整呈现及计划拍摄顺序后分别核对剧本场序、剧情时间和镜头顺序，任务先后不改变剧情因果。 | 在 backend 执行 `uv run --frozen pytest --noconftest tests/agent_validation/test_plan_shots.py -k without_model -q`（实跑锁定环境 .venv/bin/python -m pytest），2 项通过。首败为新增范围 422，修后多出未选条目仍获 200，再修后范围多项、漏项和空白均 422，失败后重读未变 [L24](issues/08-cross-scene-shot.md#L24) |
| [08.4](issues/08-cross-scene-shot.md#L16) 重开后环境与反应镜头可按表达目的成立，只关联实际涉及的动作和事件，不虚构剧本引句或修改分场。 | 在 backend 执行 `uv run --frozen pytest --noconftest tests/agent_validation/test_plan_shots.py -k without_model -q`（实跑锁定环境 .venv/bin/python -m pytest），2 项通过。首败为新增范围 422，修后多出未选条目仍获 200，再修后范围多项、漏项和空白均 422，失败后重读未变 [L24](issues/08-cross-scene-shot.md#L24) [L25](issues/08-cross-scene-shot.md#L25) |

<a id="t09"></a>
### 09 局部沿用原稿镜头 · 前置 [04](#t04)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [09.1](issues/09-source-shots.md#L13) 分别从逐镜原稿及混合原稿进入，按已采用剧本的映射显示原稿镜号、实际出处、沿用和重做范围。 | 在 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_originals.py tests/agent_validation/test_plan_shots.py -k without_model -q`。首败为 07 条目写成 08 返回 200，修后 422 [L24](issues/09-source-shots.md#L24) [L25](issues/09-source-shots.md#L25) |
| [09.2](issues/09-source-shots.md#L14) 沿用部分保留明确镜数、顺序、时长、拍摄要求及人工安排，只补缺失细节，受保护要求改变前须核对。 | 在 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_originals.py tests/agent_validation/test_plan_shots.py -k without_model -q`。首败为 07 条目写成 08 返回 200，修后 422 [L24](issues/09-source-shots.md#L24) |
| [09.3](issues/09-source-shots.md#L15) 在两个编号间放入未编号剧情，能定位到实际承担处或明确的补镜建议，未处置前不能记为已覆盖。 | 在根目录用 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planOriginal.browser.mjs`，37109、38109，隔离 SQLite 与媒体目录。首败为无沿用入口，补实现后取消按钮定位失败，补无障碍名 [L25](issues/09-source-shots.md#L25) |
| [09.4](issues/09-source-shots.md#L16) 取消重做再重开，未选位置与原安排不变。原稿和原文只供追溯，事实或分场问题返回章节。 | 在根目录用 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planOriginal.browser.mjs`，37109、38109，隔离 SQLite 与媒体目录。首败为无沿用入口，补实现后取消按钮定位失败，补无障碍名 [L25](issues/09-source-shots.md#L25) |

<a id="t10"></a>
### 10 明确约束与遗漏定位 · 前置 [05](#t05)、[07](#t07)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [10.1](issues/10-shot-checks.md#L13) 无模型输入三次敲击与第三声后转身的明确条件，分别检查跨镜两加一、漏一声、多一声和转身提前，返回实际位置。 | 在工厂方案中核定敲门三声及转身的 after，按 05 已有来源将第一、二声放入同镜，第三声放在下一镜。实际发生仅计「本镜落实」 [L24](issues/10-shot-checks.md#L24) |
| [10.2](issues/10-shot-checks.md#L14) 检查受保护对白、发声者、交接次数、总时长、局部时限及人工例外，能区分明确冲突与需人判断的表达。 | S02a V1 已确认身份的合成剧本中，正式发声职责林渡与文字阿旧不符、没有对白字位、应接住而没有实际交接均报告。补对白并由两位参与者换手，仅余发声者不符 [L25](issues/10-shot-checks.md#L25) |
| [10.3](issues/10-shot-checks.md#L15) 对照剧本到镜头及镜头到剧本，缺整镜可定位到应出现的区间。空目标、错引用、额外内容或覆盖人工约束不能静默通过。 | 完整漏掉转身时返回敲门和离开两镜的稳定编号，补回后独立两镜应留 2，实留 2。空目标、错引用和额外字段均 422 且修订不变 [L26](issues/10-shot-checks.md#L26) |
| [10.4](issues/10-shot-checks.md#L16) 保留可独立成立的内容。正确反应镜头、获准重现及已确认例外不误报，问题具备依据、影响和下一步。 | 完整漏掉转身时返回敲门和离开两镜的稳定编号，补回后独立两镜应留 2，实留 2。空目标、错引用和额外字段均 422 且修订不变 [L26](issues/10-shot-checks.md#L26) |

<a id="t11"></a>
### 11 简单场次智能草案 · 前置 [01](#t01)、[05](#t05)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [11.1](issues/11-simple-draft.md#L13) 从已核定专业设计选择一个简单场次，查看本次范围并主动批准。仅实际获准部分进入任务，本次建议不改共同设计。 | 联验。Node 24.22.1、Chrome，根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs` [L24](issues/11-simple-draft.md#L24) |
| [11.2](issues/11-simple-draft.md#L14) 清晨工厂空镜直接细化已有摄影要求与汽笛声，不增加固定安排轮次、无关专业任务、人物或新事件。 | 无 .env 的 backend 下 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_shooting_factory.py tests/architecture/test_execution_boundaries.py -qs` 共 42 通过 [L25](issues/11-simple-draft.md#L25) |
| [11.3](issues/11-simple-draft.md#L15) 需要工具的步骤在缺少工具能力时禁用并说明原因，手动工作保留。核对受控端实收、工具读取及提交反馈，输入对应实际采用的剧本和设计，不携带无关章节或未授权资料。 | 无 .env 的 backend 下 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_shooting_factory.py tests/architecture/test_execution_boundaries.py -qs` 共 42 通过 [L25](issues/11-simple-draft.md#L25) |
| [11.4](issues/11-simple-draft.md#L16) 返回方案能重开草案、定位待审位置和原任务，未审候选不替换正式分镜，未选场和已有人工设计保持。 | 联验。Node 24.22.1、Chrome，根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs` [L24](issues/11-simple-draft.md#L24) [L25](issues/11-simple-draft.md#L25) |

<a id="t12"></a>
### 12 独立审查与双向查证 · 前置 [10](#t10)、[11](#t11)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [12.1](issues/12-independent-review.md#L13) 智能分镜提交后默认进入独立上下文审查，可沿用同一模型。核对实际收到的核定依据、相关邻接内容与候选，不能照抄生成者的自评。 | 受控 V2 首败 KeyError draft_review [L24](issues/12-independent-review.md#L24) |
| [12.2](issues/12-independent-review.md#L14) 先核实可确定的条件，再双向查验遗漏、无依据新增、错配、提前揭示及拍法偏差，缺失内容能指到应出现的位置。 | 受控回包同时给出有效风险、空目标、外场引用和额外字段，只保留有效意见并标审查未完成 [L25](issues/12-independent-review.md#L25) |
| [12.3](issues/12-independent-review.md#L15) 同时送入额外字段、空目标、错引用及合理例外，只有可唯一无损处理的偏差可直接整理，不猜测改写内容。 | 受控回包同时给出有效风险、空目标、外场引用和额外字段，只保留有效意见并标审查未完成 [L25](issues/12-independent-review.md#L25) |
| [12.4](issues/12-independent-review.md#L16) 审查结果可定位到问题、依据、范围和严重程度，保留独立有效部分。手工编辑不触发自动审查，审查本身不改正式稿。 | 受控 V2 首败 KeyError draft_review [L24](issues/12-independent-review.md#L24) |

<a id="t13"></a>
### 13 仅分镜的正式采用 · 前置 [03](#t03)、[12](#t12)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [13.1](issues/13-design-only.md#L13) 在仅做设计的方案中将通过核对的分镜正式采用，独立重读可查实际剧本、专业依据、动作、声画、预计时长和交接。 | 首次方案 PUT 返回 422 不接受 adopt_draft。受控 V2 实际 Worker、Deep Agents、工具及独立审查回执上，混合三镜的风险与建议保留，第二镜必须纠正，正式采用 07 和 08 两镜 [L24](issues/13-design-only.md#L24) |
| [13.2](issues/13-design-only.md#L14) 同时放入须纠正项、可接受风险和优化建议，须纠正项阻止相关范围采用，独立合格范围可留下，未处理项有明确去处。 | 首次方案 PUT 返回 422 不接受 adopt_draft。受控 V2 实际 Worker、Deep Agents、工具及独立审查回执上，混合三镜的风险与建议保留，第二镜必须纠正，正式采用 07 和 08 两镜 [L24](issues/13-design-only.md#L24) |
| [13.3](issues/13-design-only.md#L15) 无演员、无图片、无视频模型时仍能完成有效文字分镜，已采用和待核对数量与实际镜头一致。 | 首次浏览器找不到采用合格分镜。修后 Node 24.22.1，根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --adopt，37113、38113 [L25](issues/13-design-only.md#L25) |
| [13.4](issues/13-design-only.md#L16) 重开可从已有分镜继续准备，不预建模型分段、提示词、卡片或画布，不为业务已完成追加模型确认。 | 首次浏览器找不到采用合格分镜。修后 Node 24.22.1，根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --adopt，37113、38113 [L25](issues/13-design-only.md#L25) |

<a id="t14"></a>
### 14 复杂场次分批排镜 · 前置 [09](#t09)、[11](#t11)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [14.1](issues/14-batch-arrangement.md#L13) 复杂场次先形成可接续的镜头安排，再分组细化紧密相关的动作、对白、空间与叙事。简单场次仍可直接细化。 | 无 .env 的 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_plan_originals.py tests/architecture/test_execution_boundaries.py -qs` [L24](issues/14-batch-arrangement.md#L24) |
| [14.2](issues/14-batch-arrangement.md#L14) 混合原稿中分别保留已定位置、未编号内容、人工要求和允许重做部分，各批共享意图、空间、时点、前后状态及未分配要求。 | 无 .env 的 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_plan_originals.py tests/architecture/test_execution_boundaries.py -qs` [L24](issues/14-batch-arrangement.md#L24) |
| [14.3](issues/14-batch-arrangement.md#L15) 在一批返回中途截断，已核对部分仍可重读，按动作边界缩小未完成范围继续，不重复前批或把截断当成功。 | 无 .env 的 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_plan_originals.py tests/architecture/test_execution_boundaries.py -qs` [L24](issues/14-batch-arrangement.md#L24) |
| [14.4](issues/14-batch-arrangement.md#L16) 改变请求容量、工具分页和批次，剧本场界及受保护镜数不随之改变，检查相邻批交接和总覆盖。 | 部分核验。同场一次完整细化与拆批续作得同三镜。工具仍一次整场查阅，未独立改变分页和模型容量，未验证超过输入容量的场次、跨 Worker 接管或在任务中途公开重读已核对部分 [L25](issues/14-batch-arrangement.md#L25) |

<a id="t15"></a>
### 15 按需补齐专业设计 · 前置 [11](#t11)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [15.1](issues/15-specialist-gap.md#L13) 对比从准备直接请求分镜与已有专业设计后继续两条路径，列出已满足条件、必要缺口和拟新增的工作。 | Node 24.22.1 下从根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --direct`，另一次将参数改为 `--space` [L24](issues/15-specialist-gap.md#L24) |
| [15.2](issues/15-specialist-gap.md#L14) 共同空间安排缺失时只补获准的专业决定，不机械执行全部专业。普通参考缺失不阻止文字分镜。 | Node 24.22.1 下从根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --direct`，另一次将参数改为 `--space` [L24](issues/15-specialist-gap.md#L24) [L25](issues/15-specialist-gap.md#L25) |
| [15.3](issues/15-specialist-gap.md#L15) 需增加费用、扩大范围或调整导演方向、剧情及揭示时先停下让用户选择，拒绝不撤下原有设计。 | 费用未知且最多两次请求，预览要求额外费用、扩围或改动方向、剧情与揭示另行确认 [L26](issues/15-specialist-gap.md#L26) |
| [15.4](issues/15-specialist-gap.md#L16) 核对实际调用及重读，已满足的专业要求不重做，缺口补齐后只继续受权范围，不夹带未批准的任务。 | 无 .env 的 backend 下运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py -qs` [L25](issues/15-specialist-gap.md#L25) |

<a id="t16"></a>
### 16 分镜补漏与确认对象 · 前置 [06](#t06)、[11](#t11)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [16.1](issues/16-object-gap.md#L13) 对疑似遗漏的制作对象先查本场已有参与者和实际成员，已存在者不按别名再建一份。 | backend 下 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_backfill.py -qs`。首败“护士长”和局部称呼“大姐”被当成两个新对象 [L24](issues/16-object-gap.md#L24) |
| [16.2](issues/16-object-gap.md#L14) 确有缺口时显示依据和受影响镜头，进入对象候选核对。普通缺图与缺必要制作对象分别处理。 | 根目录 Node 24.22.1，`CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planBackfill.browser.mjs`，独立 SQLite 和文件目录，37216、38216。从章节画布打开两镜共用条目的方案 [L25](issues/16-object-gap.md#L25) |
| [16.3](issues/16-object-gap.md#L15) 确认只使该对象成为本场可用依据，不自动绑图、继续推理或购买下一轮。拒绝和暂缓后可查仍未解决的位置。 | backend 下 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_backfill.py -qs`。首败“护士长”和局部称呼“大姐”被当成两个新对象 [L24](issues/16-object-gap.md#L24) [L25](issues/16-object-gap.md#L25) |
| [16.4](issues/16-object-gap.md#L16) 重开后可从待办回到原镜头，按实际选择再继续，其他已核定对象及人工决定不变。 | 根目录 Node 24.22.1，`CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planBackfill.browser.mjs`，独立 SQLite 和文件目录，37216、38216。从章节画布打开两镜共用条目的方案 [L25](issues/16-object-gap.md#L25) |

<a id="t17"></a>
### 17 多前场状态与承接说明 · 前置 [06](#t06)、[11](#t11)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [17.1](issues/17-continuity-basis.md#L13) 第三场同时使用第一场左手钥匙和第二场右手伤，显示各自来源、时间及适用参与者，无需前两场都已完成分镜。 | backend 无 .env，合成 SQLite、独立存储与本机回环 [L24](issues/17-continuity-basis.md#L24) [L25](issues/17-continuity-basis.md#L25) |
| [17.2](issues/17-continuity-basis.md#L14) 分别以已有状态和创作者明确承接说明满足条件。说明不足时指出仍缺哪项事实或前场成果，不据相邻场号猜测。 | backend 无 .env，合成 SQLite、独立存储与本机回环 [L24](issues/17-continuity-basis.md#L24) |
| [17.3](issues/17-continuity-basis.md#L15) 区分仅保存说明与保存并继续，前者重开仍可查且不启动任务，后者只推进已授权部分。 | 根目录 Node 24.22.1 执行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --carry，37117、38117 [L25](issues/17-continuity-basis.md#L25) |
| [17.4](issues/17-continuity-basis.md#L16) 缺特定造型、选片或承接素材时仅相关位置保留等待，已知动作仍可设计，不假设前场成功。 | backend 无 .env，合成 SQLite、独立存储与本机回环 [L24](issues/17-continuity-basis.md#L24) |

<a id="t18"></a>
### 18 单前场等待授权 · 前置 [13](#t13)、[17](#t17)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [18.1](issues/18-single-wait.md#L13) 只依赖一份未就绪前场分镜时列出前场、目标、所等条件和本次授权。仅勾选或查看不建立自动启动权。 | 浏览器首次缺少等待选择，补后曾因离页释放与接管重叠失败，按公开编辑权入口用原窗口凭据移交后通过。根目录 Node 24.22.1，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --wait，37118、38118，章 6439adb1、方案 987adc32、任务 6922f5df [L24](issues/18-single-wait.md#L24) |
| [18.2](issues/18-single-wait.md#L14) 明确授权后关闭页面，前场就绪时重新核对发起人、资格、依据、范围和剩余额度，重复通知至多启动一次。 | 浏览器首次缺少等待选择，补后曾因离页释放与接管重叠失败，按公开编辑权入口用原窗口凭据移交后通过。根目录 Node 24.22.1，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --wait，37118、38118，章 6439adb1、方案 987adc32、任务 6922f5df [L24](issues/18-single-wait.md#L24) [L25](issues/18-single-wait.md#L25) |
| [18.3](issues/18-single-wait.md#L15) 分别验证撤销、前场失败及授权失效，均不擅自重试。原任务、等待原因和可选下一步可查。 | backend 无 .env，.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_wait.py -qs。首败 422 不识别 wait_for_scene [L25](issues/18-single-wait.md#L25) |
| [18.4](issues/18-single-wait.md#L16) 可单独停止一场或撤销未启动的后续工作，已完成成果仍在。人工补齐后按当前有效决定继续。 | backend 无 .env，.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_wait.py -qs。首败 422 不识别 wait_for_scene [L25](issues/18-single-wait.md#L25) |

<a id="t19"></a>
### 19 多前场未就绪时局部暂停 · 前置 [18](#t18)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [19.1](issues/19-multi-wait.md#L13) 同一后场确实缺两份直接前场成果，逐项列明解除条件，只有依赖位置暂停，其他独立场次可继续。 | 首次缺两份仍返回 200 queued。修后明确钥匙、伤势两项，直接生成及单场等待均 409，重读任务列表不变 [L24](issues/19-multi-wait.md#L24) |
| [19.2](issues/19-multi-wait.md#L14) 先恢复一份再恢复全部，缺项准确变化。条件齐全后等待用户继续，不串接两个单前场授权变相自动运行。 | 首次齐备后实收缺正式镜头，修后第 3 场工具反馈包含“钥匙在左手”和“右手有伤口”。单份恢复只提示伤势，拒绝再授权单场自动等待 [L25](issues/19-multi-wait.md#L25) |
| [19.3](issues/19-multi-wait.md#L15) 二十场只批准部分工作，核对未选、已成、受阻和可继续各自范围，不因某场等待撤下同批可用分镜。 | 二十场合成剧本，前两场手写，第 4 场先生成，第 3 场后继续，原任务仍成功，未选第 20 场不入实收。独立授权两次共 6 次文本请求、2 次工具，另有身份一次 [L26](issues/19-multi-wait.md#L26) |
| [19.4](issues/19-multi-wait.md#L16) 无可执行工作时释放执行资源，重开仍保留等待依据。继续只运行所选剩余部分，无视频请求。 | 受阻时没有待领取任务，重开保留依据，手动只继续本场。未单独测进程空闲占用、MySQL 并发、真实语义或费用，未观测用量未知 [L27](issues/19-multi-wait.md#L27) |

<a id="t20"></a>
### 20 前场变化与授权复核 · 前置 [18](#t18)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [20.1](issues/20-recheck-dependencies.md#L13) 分别改变前场未被使用的细节及实际使用的状态、参考、时机，只有相关后场重新核对。 | 受控 V2 首败为钥匙承接外发同场无关的“树梢摇动”。修后工具反馈包含左手钥匙与右手伤口，实收无树梢。未覆盖真实媒体参考 [L24](issues/20-recheck-dependencies.md#L24) |
| [20.2](issues/20-recheck-dependencies.md#L14) 所需依据不变保留原等待和有效成果。依据变化或不能确认时暂停受影响位置，旧授权不能启动新工作。 | 停止 Worker，提交后仅修改树梢再启动，首败为领取失败，修后通过。再次停止，提交后修改引用时长再启动，任务失败，实收保持十次（身份一次，三次分镜各三次） [L25](issues/20-recheck-dependencies.md#L25) |
| [20.3](issues/20-recheck-dependencies.md#L15) 构造循环及无法解除的依赖，能定位相互等待的场次、说明原因并停止，无反复唤醒或占用执行资源。 | 反向等待首次仅有通用提示。修后 422 定位第 1、2 场和循环原因，原单向等待未受影响，串接 409 [L26](issues/20-recheck-dependencies.md#L26) |
| [20.4](issues/20-recheck-dependencies.md#L16) 取消、局部修正或补充说明后重读，独立场次不被批量撤下，用户可在当前有效条件下重新选择。 | 独立第 4 场在前场局部修改后仍可采用。复用取消后重新授权、前场失败、同步换稿及重读 [L27](issues/20-recheck-dependencies.md#L27) |

<a id="t21"></a>
### 21 指定范围审查与邻接复查 · 前置 [08](#t08)、[12](#t12)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [21.1](issues/21-scoped-review.md#L13) 从手写稿或智能稿主动选单镜、单场、多场、覆盖或指定专业审查，发起前可核对范围。手改本身不触发请求。 | 公开 V2 首次单镜、多场均 422 [L24](issues/21-scoped-review.md#L24) |
| [21.2](issues/21-scoped-review.md#L14) 首次检查场内及必要衔接，单镜变更后只复查实际相关对白、状态、连续性和声音，查看邻镜不取得修改权。 | 公开 V2 首次单镜、多场均 422 [L24](issues/21-scoped-review.md#L24) |
| [21.3](issues/21-scoped-review.md#L15) 区分已查、未查、资料受限及检查失败，不能将未完成审查显示为没有问题。问题可追到依据及承担处。 | 多场覆盖实收两场与各镜承担位置，保留有效依据不足意见，拒绝越界位置并标未完成 [L25](issues/21-scoped-review.md#L25) |
| [21.4](issues/21-scoped-review.md#L16) 必须修正、需人工取舍、可接受风险与优化建议有不同处理，制作能力不足不抹去仍成立的分镜。 | 多场覆盖实收两场与各镜承担位置，保留有效依据不足意见，拒绝越界位置并标未完成 [L25](issues/21-scoped-review.md#L25) |

<a id="t22"></a>
### 22 手动拆镜与内容分配 · 前置 [05](#t05)、[07](#t07)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [22.1](issues/22-split-shot.md#L13) 在动作、台词、声音及指定时点分别拆镜，也能按剧本位置说明切点，显示每个新镜的意图、参与者、声画和拍法。 | 无模型公开接口首败 422 拒绝 split_shot，补后动作、声音、时点、剧本位置四组通过。5 秒雨声，第 1 秒起停 2 秒，第 2 秒起动作 2 秒，切为 2 + 3 秒，停顿分别 1 秒，后镜动作从零开始 [L24](issues/22-split-shot.md#L24) |
| [22.2](issues/22-split-shot.md#L14) 拆后新镜各有稳定指向，保留到原镜和剧本位置的对应，实际适用的共同要求、局部例外和已有设计引用可追。 | 夜入工厂公开回读两镜各有袖口和握柄设计，门框遮挡例外仅后镜，第三声由原 3.5 秒变成后镜 1.5 秒。原先测试直接取前镜 cue_start 报 KeyError，按空值省略契约更正 [L25](issues/22-split-shot.md#L25) |
| [22.3](issues/22-split-shot.md#L15) 核对明确总时长、局部停顿、并行动作及跨镜发声，预计变化可见，不能静默删掉冲突内容。 | 无模型公开接口首败 422 拒绝 split_shot，补后动作、声音、时点、剧本位置四组通过。5 秒雨声，第 1 秒起停 2 秒，第 2 秒起动作 2 秒，切为 2 + 3 秒，停顿分别 1 秒，后镜动作从零开始 [L24](issues/22-split-shot.md#L24) |
| [22.4](issues/22-split-shot.md#L16) 取消保留原镜。确认后公开重读新顺序及承接，未选镜头不变，手动拆镜不调用模型。 | 根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planTiming.browser.mjs --split`，37122、38122。首次生成客户端换行触发 Vite 重载导致建章超时，独立复跑首败找不到拆镜按钮，实装后仍需显式可访问名称避免双字按钮空格 [L26](issues/22-split-shot.md#L26) |

<a id="t23"></a>
### 23 一次性要求待定与归位 · 前置 [22](#t22)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [23.1](issues/23-one-flash.md#L13) 将只闪一次的要求置于两个新镜边界，无法判断归属时在本次拆分保留一个可定位待办，不能丢弃、复制或报完整。 | 无模型 V1 首败为两组期望一条待办均得到零条。修后 3 秒转身在第 1 秒拆分，门外闪光要求与原说明、两个新镜 UUID 均可回读，两镜尚无落实，缺口只报一次 [L24](issues/23-one-flash.md#L24) |
| [23.2](issues/23-one-flash.md#L14) 关闭重开后仍可从待办看到原要求、相关新镜和未覆盖处，其他已明确要求的分配不丢失。 | 无模型 V1 首败为两组期望一条待办均得到零条。修后 3 秒转身在第 1 秒拆分，门外闪光要求与原说明、两个新镜 UUID 均可回读，两镜尚无落实，缺口只报一次 [L24](issues/23-one-flash.md#L24) |
| [23.3](issues/23-one-flash.md#L15) 人工指定前镜或后镜后，覆盖结果恰好一次，另一镜无多余闪光，已解决项退出待办。 | 镜内起点 1 秒和未填分别指定前镜、后镜，经原有 apply_design 保存回读，只有目标镜 here，闪光缺口退出。backend 运行 `uv run --frozen pytest -q tests/agent_validation/test_plan_{constraints,split,shots}.py` 的等价虚拟环境命令，12 过，3 项受控提供方本地监听被沙箱拒绝 [L25](issues/23-one-flash.md#L25) |
| [23.4](issues/23-one-flash.md#L16) 未指定、取消和手工指定均无智能请求，单独请求建议的授权与采用由后续智能调整流程处理。 | 根目录 Node 24.22.1 运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planConstraints.browser.mjs --flash`，端口 37123、38123。首败为拆镜预览缺少待定提示。未验证自由文字语义、真实费用、主动建议及视频正向对照 [L26](issues/23-one-flash.md#L26) |

<a id="t24"></a>
### 24 相邻镜头合并与拍法冲突 · 前置 [05](#t05)、[07](#t07)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [24.1](issues/24-merge-shots.md#L13) 甲乙丙顺序下不能直接合并甲丙。调为甲丙乙后仅取甲丙当前内容，乙保持原样，不能连续表达时说明限制。 | 公开接口首败 422，原契约不识别合镜。修后甲乙丙直接合甲丙 409，调为甲丙乙后两场 gate、mill 和两份原镜保留，画面「关门 → 转身」，乙镜完整不变 [L24](issues/24-merge-shots.md#L24) |
| [24.2](issues/24-merge-shots.md#L14) 合并后保留两个原镜的对应、剧本出处和跨场联系，兼容的两个阶段拍法按实际次序呈现。 | 公开接口首败 422，原契约不识别合镜。修后甲乙丙直接合甲丙 409，调为甲丙乙后两场 gate、mill 和两份原镜保留，画面「关门 → 转身」，乙镜完整不变 [L24](issues/24-merge-shots.md#L24) |
| [24.3](issues/24-merge-shots.md#L15) 固定机位与跟拍互斥时可改选、调整、重设或取消。不自行舍弃人工决定，取消后重读仍是原稿。 | 根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planTiming.browser.mjs --merge`，37124、38124。首次上游身份分析回读仍 running，复跑找不到与下一镜合并按钮 [L25](issues/24-merge-shots.md#L25) |
| [24.4](issues/24-merge-shots.md#L16) 检查总长、停顿、跨镜台词和并行动作，估时不覆盖硬限制。确认重开可见新镜与剩余镜，手动操作无模型调用。 | 根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planTiming.browser.mjs --merge`，37124、38124。首次上游身份分析回读仍 running，复跑找不到与下一镜合并按钮 [L25](issues/24-merge-shots.md#L25) |

<a id="t25"></a>
### 25 智能结构调整候选 · 前置 [12](#t12)、[23](#t23)、[24](#t24)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [25.1](issues/25-structure-proposal.md#L13) 仅对主动指定的范围提出增删、拆合和调序候选，查看候选时正式顺序、已采用拍法与人工要求不变。 | V2 首败为方向任务提交 422，扩展操作后第二轮首败同为 422。受控回环、实际 Worker、Deep Agents、plan-structure、read_direction_scope 核对所选镜头的人工全景，第三镜范围外人工稿未外发 [L23](issues/25-structure-proposal.md#L23) |
| [25.2](issues/25-structure-proposal.md#L14) 对未分配的闪光单独请求一次建议，候选指明承担镜头和时点，采用后只有一次，拒绝后仍可手工核对。 | 根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planConstraints.browser.mjs --structure`，37125 和 38125。首次身份分析回读仍 running，重试在「请求结构建议」超时 [L24](issues/25-structure-proposal.md#L24) |
| [25.3](issues/25-structure-proposal.md#L15) 错误合并、越界改动、删减关键剧情或改动人工约束时指出问题和允许范围，不能把普通修正许可当结构变更授权。 | V2 首败为方向任务提交 422，扩展操作后第二轮首败同为 422。受控回环、实际 Worker、Deep Agents、plan-structure、read_direction_scope 核对所选镜头的人工全景，第三镜范围外人工稿未外发 [L23](issues/25-structure-proposal.md#L23) |
| [25.4](issues/25-structure-proposal.md#L16) 明确选择后只应用所见对应，取消恢复原状态。核对实际调用，采用现有建议不追加生成。 | 根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planConstraints.browser.mjs --structure`，37125 和 38125。首次身份分析回读仍 running，重试在「请求结构建议」超时 [L24](issues/25-structure-proposal.md#L24) |

<a id="t26"></a>
### 26 补漏与局部修正复查 · 前置 [21](#t21)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [26.1](issues/26-local-repair.md#L13) 对漏掉声音和缺少动作收尾分别提交局部修正，只查本问题、既有尝试、允许范围、保护内容与必要邻镜。 | 部分核验。公开请求首败 422，修后分别触发补声音、补动作 [L22](issues/26-local-repair.md#L22) |
| [26.2](issues/26-local-repair.md#L14) 先更新候选，再复查原问题、相关要求及邻接对白、交接状态和声音，未授权邻镜保持原内容。 | 部分核验。查阅、提交、复查实收三次，复查收到追加后的候选和原邻镜，采用前方案未改，采用后只有原编号声音或画面末尾变化 [L23](issues/26-local-repair.md#L23) |
| [26.3](issues/26-local-repair.md#L15) 分别制造修正无效、新增阻断和部分解决，保留原可用稿、诊断及独立有效部分，不将问题稿正式采用。 | 部分核验。重复原文、提前转身冲突、门仅半掩均无法采用，保留原稿和先前补声 [L24](issues/26-local-repair.md#L24) |
| [26.4](issues/26-local-repair.md#L16) 新增镜头、调序、删内容或改重要创作决定停在人工取舍，不因批准眼前变化启动下一轮。 | 部分核验。夹带镜头、调序、删除、重要取舍均留人工处理，尝试采用返回 409，未增加模型请求。未覆盖追加文本内隐含的创作改动 [L25](issues/26-local-repair.md#L25) |

<a id="t27"></a>
### 27 同一问题的修正上限 · 前置 [26](#t26)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [27.1](issues/27-repair-limit.md#L13) 同一操作内按问题实质、依据与影响累计。换措辞、换 Agent、改镜号、拆子任务、分批或恢复均沿用尝试次数。 | 部分。单操作冻结一个镜头、专业、条目、原稿和邻镜，第二次 Deep Agent 沿用同一任务和工具，复用宿主已收响应和修正计量。未覆盖跨子任务、跨批次、改镜号和 MySQL 接管，不推断同义问题识别 [L24](issues/27-repair-limit.md#L24) |
| [27.2](issues/27-repair-limit.md#L14) 默认只修正一次。分别以有效新依据、实质进展为条件，仍需授权、剩余额度和必要复查余量均足够才可再修一次，禁止第三次。 | 部分。初次补漏回执计零，追加授权首报 422，支持新字段后有进展仍只发三次 [L25](issues/27-repair-limit.md#L25) |
| [27.3](issues/27-repair-limit.md#L15) 无进展、重复、被否决、无可行路径、额度不足或须人工决定时停止相应尝试，独立项仍可继续。 | 部分。无效引文三次、重复提交五次、未获授权三次。工具响应限定原范围，未覆盖同操作多问题、独立继续或人工否决后的接续 [L26](issues/27-repair-limit.md#L26) |
| [27.4](issues/27-repair-limit.md#L16) 按工具反馈、实际请求和任务回执核对停止原因，业务可判定完成后无最后确认请求或外层重跑。 | 部分。受控提供方核对实际请求及任务分阶段修正次数，另核对方案累计七次。未验证真实语义与费用，未观测用量未知 [L27](issues/27-repair-limit.md#L27) |

<a id="t28"></a>
### 28 集中取舍与配套采用 · 前置 [16](#t16)、[25](#t25)、[26](#t26)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [28.1](issues/28-repair-decisions.md#L13) 先处理可独立成立的部分，把跨镜共同问题合并展示一次，能查到各受影响位置、候选差异和仍未解决内容。 | 根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --inspect --adopt --correct --choices --retry`，37128、38128。初次 Vite 因生成客户端刷新，重试缺取舍原因 [L27](issues/28-repair-decisions.md#L27) |
| [28.2](issues/28-repair-decisions.md#L14) 分别和批量选择独立修改，必须配套的动作、状态与声音共同采用或保留，不形成半套结果。 | 公开任务首次提交 package 返回 422。修后真实 Worker、Deep Agents、局部修正 Skill、工具和受控提供方按三镜合成章查阅并复审 [L23](issues/28-repair-decisions.md#L23) [L27](issues/28-repair-decisions.md#L27) |
| [28.3](issues/28-repair-decisions.md#L15) 区分采用眼前候选、继续智能修正、重新执行、拒绝和暂缓。确认遗漏对象不自动触发后续请求。 | 首次 restart 返回 422。修后继续修正包含前次候选与冲突，重新执行不带前两次尝试 [L24](issues/28-repair-decisions.md#L24) [L27](issues/28-repair-decisions.md#L27) |
| [28.4](issues/28-repair-decisions.md#L16) 手改后旧答复不得覆盖现值。重开可查拒绝及暂缓原因，未改变依据时已否决建议不反复出现。 | 首轮暂缓 422，修后独立任务结果可查原因。重复建议换任务拒绝时，旧暂缓回执仍为 defer，修后相同依据、候选及本人均按拒绝处理。手改第三镜风声后，旧答复及仅改修订的答复均 409，重读未覆盖 [L25](issues/28-repair-decisions.md#L25) [L27](issues/28-repair-decisions.md#L27) |

<a id="t29"></a>
### 29 中断后继续有效草案 · 前置 [14](#t14)、[27](#t27)、[28](#t28)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [29.1](issues/29-resume-draft.md#L13) 分别在排镜分批、修正后待复查和待人工决定时中断，重开显示最后有效候选、已核对范围和未完成项。 | 分批和修正中断首败均为缺 draft_checkpoint。受控 V2 的清晨工厂 07、灯亮、08 场次在第四次外发前 Worker 退出 81，回读首镜与待细化 2、3 [L22](issues/29-resume-draft.md#L22) |
| [29.2](issues/29-resume-draft.md#L14) 恢复前核对当前资格、依据、有效授权、原回执及剩余额度，未明请求先查明，不重复已成功的工作。 | 复用 verify_direction、预算宿主和已收输入匹配。接管不再外发已收请求，第二批断连反例停在失败且首镜仍可查，正式方案不变 [L23](issues/29-resume-draft.md#L23) |
| [29.3](issues/29-resume-draft.md#L15) 恢复后保留拒绝、暂缓、人工修改及同一问题已消耗次数，从实际缺口继续，独立有效分批结果不丢失。 | 排镜接管后 [2,3] 截断，依次只补 [2]、[3]，首镜仍在且共 7 次模型、1 次工具。修正前两次已发，接管仅发独立复查，整组方案累计修正 7 次，采用后邻镜和远镜未改 [L24](issues/29-resume-draft.md#L24) |
| [29.4](issues/29-resume-draft.md#L16) 核对恢复前后实际工具与外发次数，范围扩大或追加消耗另请决定。已完成、等待及停止理由分别可读。 | 浏览器首败等待待细化超时。修后通知遮住任务历史按钮，改用键盘进入 [L25](issues/29-resume-draft.md#L25) |

<a id="t30"></a>
### 30 生成、发现和修正分项验证 · 前置 [13](#t13)、[15](#t15)、[29](#t29)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [30.1](issues/30-review-benchmark.md#L13) 固定核定剧本、专业设计、正确样本、允许差异和应保留项，分别运行生成、独立审查及局部修正，标准答案不回送给被验 Agent。 | 受控通过。13、15、29 已在 8c330ae4b [L22](issues/30-review-benchmark.md#L22) |
| [30.2](issues/30-review-benchmark.md#L14) 逐例注入敲两声或四声、提前转身、错发声者、重复台词、提前揭示、换手、错误时长、漏镜及无依据新增，另测合理重现、转交与误解。 | 初稿 12 组，正确及允许重现 2 组，10 组各 1 处偏差。应保留的第二镜转交与误解在非漏镜组 11/11 原样保留 [L23](issues/30-review-benchmark.md#L23) |
| [30.3](issues/30-review-benchmark.md#L15) 单列初稿偏差及正确保留，审查逐项给出位置、证据、误报、漏报、命中占已报与应报比例，零分母标不适用。 | 门口第 1 镜依据 gate 正文，敲两声报少一声、四声报多一声、提前转身报动作提前、错发声者报说话者错误、重复台词报多说一次、提前揭示报身份曝光、无依据新增报多出坍塌，换手刻意漏报。另两例提供方均未报，规则独立报 gate 第 1 镜要求 5 秒实为 4 秒、pass 位置 0 缺少承担镜头，依据为转交与误解原文 [L24](issues/30-review-benchmark.md#L24) |
| [30.4](issues/30-review-benchmark.md#L16) 按获准可修原问题统计解决、残留、新阻断及有效成果保留数。确定性关键条件全对、独立有效成果全部保留，停止和等待不计修正成功。 | 同一门口动作停在两声，独立授权三次补齐后续。仅补门未开仍残留 1，补齐但提前露面新增阻断 1，二者采用均 409 [L25](issues/30-review-benchmark.md#L25) |

<a id="t31"></a>
### 31 单段直配与能力组合 · 前置 [02](#t02)、[03](#t03)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [31.1](issues/31-single-segment.md#L13) 对一镜单段和人工给定的明确安排，使用实际模型能力核对类别、模式、分辨率、画幅、时长、声音及参考组合，直接保存可行位置。 | 首败是方案 PUT 拒绝 plan_video，422。修后单镜保存、独立重读一致 [L24](issues/31-single-segment.md#L24) |
| [31.2](issues/31-single-segment.md#L14) 分别核验连续时长边界和离散秒数。全局允许但当前模式或分辨率不支持的组合不能采用，定位不成立条件。 | 首个反例把离散 [5, 8] 之外的 6 秒错误采纳，200。修后 422 且 GET 仍是原修订 [L25](issues/31-single-segment.md#L25) |
| [31.3](issues/31-single-segment.md#L15) 必要时长或模式不明时暂停有关规划，未声明可选能力及未知费用标明未知，不据模型名称补值。 | 复用 03 的已选能力，删除模型、类别不符或无时长不能新选，当前模式不支持不能直配。费用未知，未指定声音保留 null [L26](issues/31-single-segment.md#L26) |
| [31.4](issues/31-single-segment.md#L16) 无需视频凭据即可规划。公开重读对应拍法、用途与承担范围，位置不依赖生成卡、文件名或执行次数，直配无智能及媒体调用。 | 隔离 SQLite、无凭据 OpenAI 合成模型，公开保存及重读均保留镜头、主拍法、用途、范围与配置。浏览器沙箱监听受限，授权后首败为无「直配视频」 [L27](issues/31-single-segment.md#L27) |

<a id="t32"></a>
### 32 图片、外部制作与纯声音 · 前置 [02](#t02)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [32.1](issues/32-other-uses.md#L13) 同镜分别规划起始图、结束图、关键画面和独立图片，按用途及位置分别保存，已有适用素材可复用。 | 通过。E-08 同一主拍法分存 start_frame、end_frame、key_frame、image 和 external 五个位置 [L24](issues/32-other-uses.md#L24) |
| [32.2](issues/32-other-uses.md#L14) 外部制作可仅保存要求和来源。黑场、纯声音及后期表达可仅有设计说明，不强配视频、首尾图或验收任务。 | 通过。V1 黑场纯雨声七秒仅留设计即可保存，视频列表为空，外部可仅记要求与来源 [L25](issues/32-other-uses.md#L25) |
| [32.3](issues/32-other-uses.md#L15) 缺视频能力时保留手工安排，不虚报可执行。无解时可保留设计、选择外部制作或返回调整。 | 通过。V1 明确不选视频模型，五项安排独立保存并逐项重放，均不附视频或可执行标记 [L26](issues/32-other-uses.md#L26) |
| [32.4](issues/32-other-uses.md#L16) 退出重开对照各位置、来源和待补项，既有镜头和预计时长不变，无隐式生成。 | 通过。浏览器首败找不到「图片与外部制作」，后续测试误用 mill.png 定位，按文件库展示名 mill 修正 [L27](issues/32-other-uses.md#L27) |

<a id="t33"></a>
### 33 手动分段与动作接点 · 前置 [07](#t07)、[31](#t31)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [33.1](issues/33-manual-segments.md#L13) 按动作或时间指定接点，手动拆段、合并相邻段、调整使用范围、时长与承接方式，始终属于原镜头及拍法。 | 样本通过。任意段可从中点拆开，在保存前调整秒数、动作接点与承接方式。直接保存同镜同主拍法，未覆盖备选 [L22](issues/33-manual-segments.md#L22) |
| [33.2](issues/33-manual-segments.md#L14) 逐段保留动作、对白、停顿、声画起止及承担次数。相邻处核对姿态、持物、机位、方向、光线、声音和动作进度。 | 样本通过。共用前段 end 与后段 start，承接方式记在前段 handoff [L23](issues/33-manual-segments.md#L23) |
| [33.3](issues/33-manual-segments.md#L15) 明确安排直接校验能力组合，无法满足说明具体限制，不强改剧情、压缩表演或自动改写接点。 | 样本通过。沿用模式、分辨率、时长与参考组合校验 [L24](issues/33-manual-segments.md#L24) |
| [33.4](issues/33-manual-segments.md#L16) 重开识别原位置及新旧对应，手工调整无模型调用，分段不会增加分镜数或把两段计作两种拍法。 | 样本通过。拆分左段保留原编号，右段新编号，sources 保留来源 [L25](issues/33-manual-segments.md#L25) |

<a id="t34"></a>
### 34 离散时长与制作余量 · 前置 [33](#t33)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [34.1](issues/34-duration-allowance.md#L13) 对十二秒连续跟拍及仅支持五秒、八秒的模型，核实第三声在第七秒结束，原镜保持一个连续镜头。 | E-04 合成剧本指定十二秒连续跟拍，第七秒敲完第三声。公开模型配置为文生视频 720p、5 或 8 秒 [L22](issues/34-duration-allowance.md#L22) [L31](issues/34-duration-allowance.md#L31) |
| [34.2](issues/34-duration-allowance.md#L14) 第一段计划生成八秒、使用七秒，第二段生成和使用均五秒。总使用十二秒，计划生成十三秒，余量一秒，素材实际时长未知。 | 按使用范围匹配生成时长，输入 0–7 和 7–12，回执为 8 和 5。按连续使用范围展示共用 12、生成 13、余量 1 秒 [L23](issues/34-duration-allowance.md#L23) |
| [34.3](issues/34-duration-allowance.md#L15) 第一段余量只保持状态，不多敲或提前转身。第二段按第三声已落、尚未转身接续，不重放第三声。 | 共享状态为第三声已落、尚未转身。手工记录 3 和 0 次，尾部保持姿态、不多敲或提前转身，后段不重放。核对文字安排，未验证真实动作或声音 [L24](issues/34-duration-allowance.md#L24) |
| [34.4](issues/34-duration-allowance.md#L16) 展示余量、重叠、费用及后期影响供核对，未知费用不计零。有满足创作要求的准确时长方案时优先避免余量，不执行裁剪。 | 固定接点，匹配满足使用范围的最短声明秒数。后段 5 秒可准确匹配，未选 8 秒。未覆盖跨拍法或已制作素材 [L25](issues/34-duration-allowance.md#L25) [L31](issues/34-duration-allowance.md#L31) |

<a id="t35"></a>
### 35 智能规划自然接点 · 前置 [05](#t05)、[34](#t34)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [35.1](issues/35-segment-planner.md#L13) 只有接点、表演或运镜需要判断且已获准时才启动智能规划。实际输入包含本镜意图、前后状态、既有安排、可行组合及本次建议。 | 授权和输入在本样本通过。直配界面先按声画标注两处以上候选接点，选择一镜授权判断 [L24](issues/35-segment-planner.md#L24) |
| [35.2](issues/35-segment-planner.md#L14) 给多个可行接点和非法秒数组合，先保留明确剧情、次数、停顿与人工要求，在可行选择中优先自然交接，再比较次数和额外时长。 | 可行组合在受控 V2 通过。声明 5、8 秒，模型名写 12 秒，给出 5、7 秒两个候选点。越界、未覆盖、夹带生成秒数、字符串秒数均失败 [L25](issues/35-segment-planner.md#L25) |
| [35.3](issues/35-segment-planner.md#L15) 核对十二秒跟拍、连续动作中切段及跨段对白，承接状态一致，不按模型名虚构参数或为迁就秒数改变表演。 | 十二秒跟拍在浏览器与 V2 通过。原镜不改，使用 7+5、生成 8+5，原第二声后手向门移动并入第一段，第三声后尚未转身的状态前后相同，次数仍为 3+0、停半秒、对白“开”“门”未丢 [L26](issues/35-segment-planner.md#L26) |
| [35.4](issues/35-segment-planner.md#L16) 能力冲突返回具体位置和可选处理，未核实的规划不供采用。直接可行的明确安排无额外智能调用。 | 能力变化反例通过。只剩 8 秒时指出 p0 和换模等选择，旧建议采用失败 [L27](issues/35-segment-planner.md#L27) |

<a id="t36"></a>
### 36 局部重排与手工接点保护 · 前置 [35](#t35)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [36.1](issues/36-local-replan.md#L13) 只指定中间片段重排，复用有效位置和既定模型，保留人工接点、两端交接状态及未选片段。 | 受控 V2 通过。十二秒跟拍，五段中仅开放 4、6 秒接点 [L24](issues/36-local-replan.md#L24) |
| [36.2](issues/36-local-replan.md#L14) 分别提交可衔接和首尾冲突的候选，检查动作、持物、运镜、声音、余量及成本变化，明确哪一端无法满足。 | 受控 V2 分别拒绝起点右手持伞改左手、终点跟拍停改继续和擅加 12 秒终点。采用可接续建议后三声和次数保留 [L25](issues/36-local-replan.md#L25) |
| [36.3](issues/36-local-replan.md#L15) 需要改前后段、放弃参考、扩大范围或调整拍法时先给取舍，可换模、改段、加余量、转外部制作或只留设计。 | 冲突提示区分起止端和原状态、候选状态，列出扩大范围、调整拍法、换模、改段、余量、参考、外部制作与暂留设计。选择由人决定，不自动改参考或外发 [L26](issues/36-local-replan.md#L26) |
| [36.4](issues/36-local-replan.md#L16) 取消或失败重读原规划，采用后仅批准范围变化。手工调整不暗调智能规划，获准重排不生成视频。 | 真实浏览器从手工拆段、改次数到勾选 5 秒接点，暂不采用重读一致，重新打开采用仅合并 2–7 秒。末次章 4d1a3c00、方案 eb4c8542、镜 43b0724b 修订 5，桌面及窄屏重读通过，增量两次文本调用 [L27](issues/36-local-replan.md#L27) |

<a id="t37"></a>
### 37 备选拍法与独立分段 · 前置 [22](#t22)、[33](#t33)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [37.1](issues/37-alternative-takes.md#L13) 同一镜头分别新增备选拍法、拆制作片段和实际拆镜，核对镜数、片段数、主拍法及总播放时长各自正确。 | API 通过。在 12 秒跟拍上按 0、4、8、12 秒排 3 个主位置，加备选仍 1 镜 12 秒 [L22](issues/37-alternative-takes.md#L22) |
| [37.2](issues/37-alternative-takes.md#L14) 整镜、单段或连续多段可有替代安排，备选独立设接点与分段，不把备选计入主线时长。 | API 通过。最初 3 个用例均因 plan_alternative 为额外字段收到 422 [L23](issues/37-alternative-takes.md#L23) |
| [37.3](issues/37-alternative-takes.md#L15) 遇到不明确、交叉、嵌套或部分重叠范围先要求整理，不能自动并入主拍法。 | API 通过。首次 ab 与 bc 交叉仍可写，修后交叉、嵌套、断开、反序、未知位置、替代终点不符、复用编号、主范围变动均拒绝，重读无变动 [L24](issues/37-alternative-takes.md#L24) |
| [37.4](issues/37-alternative-takes.md#L16) 查看备选不切换，主动切换前显示前后衔接与相关影响。取消和重开保留各自安排及正式选择。 | API 通过。切换最早误入镜头修改并收到 409 [L25](issues/37-alternative-takes.md#L25) |

<a id="t38"></a>
### 38 分段混用模型与换模复核 · 前置 [33](#t33)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [38.1](issues/38-model-changes.md#L13) 同镜不同段分别指定模型，说明混用对画面和承接的影响。重排保留原选择，只有主动要求时统一。 | 样本通过。首次混用报 422 要求同镜同模型 [L22](issues/38-model-changes.md#L22) |
| [38.2](issues/38-model-changes.md#L14) 改变时长、画幅、声音、参考组合或正文限制，分别定位受影响的接点、构图、输入和表达，保留无关决定。 | 部分通过。API 将第二段改为不支持的时长、声音、画幅、参考或不存在模型，逐次 422 指向 late，独立 GET 保留原方案 [L23](issues/38-model-changes.md#L23) |
| [38.3](issues/38-model-changes.md#L15) 区分接入变化与能力失效。只缺视频连接或余额不重做创作，读取失败不清空原值，不能满足硬条件可退回设计。 | 样本通过。无凭据可规划，停用后保留已有选择，拒绝在另一个位置新增 [L24](issues/38-model-changes.md#L24) |
| [38.4](issues/38-model-changes.md#L16) 核对受理依据与采用时实际能力，条件变化只阻止相关采用，不自动重写已采用内容或受理输入。 | 部分通过。复跑 35 接点任务受控 Worker，用意图、受理位置和范围核对实际输入，受理后撤去所需 5 秒档，采用被拒且独立重读一致，恢复后原任务可采用 [L25](issues/38-model-changes.md#L25) |

<a id="t39"></a>
### 39 按参与者指定具体参考 · 前置 [06](#t06)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [39.1](issues/39-reference-choice.md#L13) 同一位置逐层提供及撤回本次明确指定、具体位置指定、本场选图、适用视角默认或主图、可唯一辨认的已有形象参考，核对实际命中来源。 | 部分。手动指定与本场图分别可固定，换本场图不追随。未验证本次临时指定、片段覆盖、视角默认图、主图或唯一形象线索的逐级命中 [L24](issues/39-reference-choice.md#L24) |
| [39.2](issues/39-reference-choice.md#L14) 区分未选、明确不用、待核对、已失效和暂不可读。明确决定不被低层建议顶替，多解由人选，不混发或另调模型猜身份。 | 部分。未选、明确不用、待核对、缺失文件拒绝通过。未实测已存原件后来失效与临时不可读的区分、多形象消歧 [L25](issues/39-reference-choice.md#L25) |
| [39.3](issues/39-reference-choice.md#L15) 同人同图仍按参与位置保留动作、时段、来源、具体成员与用途，新选人物图默认固定，重开不随排序变化。 | 同镜同人同图分别保存体态与接表手势、出入、动作、参与者、主体。两张同名图片更换本场决定后，原图与明确不用仍不变。未验证真实演员套别或专门重排图片库 [L26](issues/39-reference-choice.md#L26) |
| [39.4](issues/39-reference-choice.md#L16) 启用时核对主体、项目、原件和可用资格并保护真实使用。预览不虚报使用，解除或重选只影响对应位置。 | 初次错误主体返回 200，修后拒绝。复用项目、原件、资格校验 [L27](issues/39-reference-choice.md#L27) |

<a id="t40"></a>
### 40 片段替身与局部换图 · 前置 [33](#t33)、[39](#t39)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [40.1](issues/40-segment-reference.md#L13) 同镜递出、接住和翻窗分别指明参与者，在指定翻窗片段使用替身和局部参考，能追到具体动作、承担时间与成员。 | 人工调度样本通过。浏览器同镜两位林渡交接怀表，左侧翻窗 2 至 4 秒，保存、独立 GET 及重开见替身甲和翻窗背影。替身为文字说明，S05b-60、61 真实人选、套别与原件成员待联验 [L24](issues/40-segment-reference.md#L24) |
| [40.2](issues/40-segment-reference.md#L14) 分别验证片段明确选图、明确不用和未指定，只有仍适用时才沿用镜头或场内决定，候选多解不自动混用。 | 部分通过。API 首败 spans 422，修后重叠仍 200，补校验后重复编号、重叠、越界、空动作、失效原件均拒绝。多解不自动取图，未实测多套造型和后续编写 [L25](issues/40-segment-reference.md#L25) |
| [40.3](issues/40-segment-reference.md#L15) 换图后重开，其他动作、本场默认、同名另一参与者和前后片段保持不变，局部修改不向上同步。 | API 样本通过。左侧前段递出、后段落地不用、右侧既有固定图、本场原件、左侧本镜选图在替换和撤销时不变 [L26](issues/40-segment-reference.md#L26) |
| [40.4](issues/40-segment-reference.md#L16) 按实际原件对照新增、替换和解除的具体用途，其他合法使用保持保护，取消选择不新增正式使用。 | API 样本通过。文件位置逐项核对翻窗背影与体态用途，替换后另一原件位置数由 2 到 3，解除回 2，原图剩余使用仍阻止删除 [L27](issues/40-segment-reference.md#L27) |

<a id="t41"></a>
### 41 实际造型双来源联验 · 前置 [40](#t40)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [41.1](issues/41-casting-integration.md#L13) 从 S05b 公开入口分别复建候选建档的项目演员及从资产库跨项目引入的独立副本，逐一记录所用版本、实际制作角色、人选、形象、套别、视角和具体非主图。 | 候选建档的项目演员待联验。缺从建档到本场参与者实际选定的可复建记录。跨项目引入的独立副本待联验 [L24](issues/41-casting-integration.md#L24) |
| [41.2](issues/41-casting-integration.md#L14) 让同场两位林渡分别递出与接住，共用图和分别用图各验一次。翻窗片段换替身，逐人逐段核对实际引用，其他动作与本场默认不变。 | 待联验。40 的集成浏览器样本仅证明手工递接和翻窗片段保存 [L25](issues/41-casting-integration.md#L25) |
| [41.3](issues/41-casting-integration.md#L15) 验证同图不同用途、跨场复用、原来源失效和明确重选。对照原件与各位置的实际使用和保护，失效不按主图静默替换。 | 待联验。每条路径分别让同图承担不同用途并跨场使用，逐位置读取原件使用与保护 [L26](issues/41-casting-integration.md#L26) |
| [41.4](issues/41-casting-integration.md#L16) 两类来源分别给结果。缺真实资料只记录最后可证位置、受阻及待联验项，同名角色、预置关系及假图不能签收，不阻止独立文字工作。 | 已分列受阻范围。故事 34、91、92、129、130 的 F-02 与 J-04 真实造型部分保持未验收 [L27](issues/41-casting-integration.md#L27) |

<a id="t42"></a>
### 42 揭示要求与参考范围 · 前置 [12](#t12)、[39](#t39)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [42.1](issues/42-reveal-protection.md#L13) 给不露脸人物明确选用正面体态参考，查看和重开均保留所选图，不因选图本身报警、撤图或强制遮脸。 | 浏览器及 API 通过。合成章节 04829872，方案 d2b44244，镜 4baed9bf 修订 2 [L22](issues/42-reveal-protection.md#L22) |
| [42.2](issues/42-reveal-protection.md#L14) 加入只在台词中提到的江涛，确认未新增出镜参与者或参考，也不扩大已确定人物的形象范围。 | 浏览器及 API 通过。合成章节 04829872，方案 d2b44244，镜 4baed9bf 修订 2 [L22](issues/42-reveal-protection.md#L22) |
| [42.3](issues/42-reveal-protection.md#L15) 对照正确遮挡与提前露脸两种拍法，审查定位到真正泄露信息的画面或声音、时点与设计要求。 | 受控 V2 通过。首败为实际外发系统指引缺“正面体态参考” [L23](issues/42-reveal-protection.md#L23) |
| [42.4](issues/42-reveal-protection.md#L16) 在倒叙及交叉呈现中分清固定身份、人物当时认知和观众已知信息。提出处理建议不改动章节事实或已选参考。 | 受控 V2 通过。首败为实际外发系统指引缺“正面体态参考” [L23](issues/42-reveal-protection.md#L23) |

<a id="t43"></a>
### 43 多用途参考与模式冲突 · 前置 [38](#t38)、[40](#t40)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [43.1](issues/43-reference-modes.md#L13) 同一原件给两位参与者使用，仅在同图、同用途、同处理且模型允许时共用一次输入，仍可分别查到两处指向。 | 通过。两位参与者选同一上传原件和同用途，普通参考一次输入保留两处 sources [L24](issues/43-reference-modes.md#L24) |
| [43.2](issues/43-reference-modes.md#L14) 把同图改作首帧、尾帧、主体和普通参考或分别设不同处理，保留各自位置和顺序，不能按文件名统一去重。 | 通过。同一图按普通参考、主体、首尾帧顺次保存，重读首帧原图和尾帧裁切右手两项顺序 [L25](issues/43-reference-modes.md#L25) |
| [43.3](issues/43-reference-modes.md#L15) 给出主体与首尾帧互斥、数量超限或模式变化的组合，逐处列出保留、调整或换模式的影响，不擅自丢弃选择。 | 通过。主体与首帧互斥、错误原件、普通参考 8 项超过实际上限 7 均返回 422，重读保持原值 [L26](issues/43-reference-modes.md#L26) |
| [43.4](issues/43-reference-modes.md#L16) 用户取消后原配置仍在。换模或选择后只复查相关用途，确定不合法的技术输入不能标为可提交。 | 已验取消、重开和改模式后重新指定，手动路径没有提交媒体入口。换模型复用 38 的逐段能力检查，12 项后端测试包含混用换模，尚未联验同图在不同真实供应商之间切换 [L27](issues/43-reference-modes.md#L27) |

<a id="t44"></a>
### 44 承接画面与待选来源 · 前置 [34](#t34)、[40](#t40)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [44.1](issues/44-handoff-frame.md#L13) 第一段计划生成八秒使用七秒，查看第七秒的设计状态和计划使用终点，不把它推断成文件末帧。 | 通过。12 秒单镜使用 7 + 5、计划生成 8 + 5，桌面和窄屏重开第七秒第三声已落，尚未转身 [L24](issues/44-handoff-frame.md#L24) |
| [44.2](issues/44-handoff-frame.md#L14) 指定前段具体输出及动态取末帧方式时，先保留来源和待满足条件，未有真实输出不能登记为已选文件。 | 通过。前段记录 {"kind":"last_frame","position_id":"door"}，只等待该位置输出 [L25](issues/44-handoff-frame.md#L25) |
| [44.3](issues/44-handoff-frame.md#L15) 需要人工选帧时只保留承接要求及等待状态，可另选明确替代画面，不虚构帧、输出、代号或可用关系。 | 通过。切换 {"kind":"manual"} 后只保留已有接点要求，不能附带文件 [L26](issues/44-handoff-frame.md#L26) |
| [44.4](issues/44-handoff-frame.md#L16) 重开区分起始图和结束图的制作用途与首尾帧的输入用途，选到素材不等于已批准后段输入，不执行实际选帧。 | 通过。另建起始图、结束图及带合成 PNG 的独立图片，后段 references 仍为空，重开标明未批准后段输入 [L27](issues/44-handoff-frame.md#L27) |

<a id="t45"></a>
### 45 固定、动态与待素材引用 · 前置 [44](#t44)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [45.1](issues/45-source-availability.md#L13) 用获准已存素材和缺失来源分别检验固定选图、明确动态跟随及待选承接，能查当前依据和解析状态。 | 通过。沿用 44 的按前段位置等文件末帧、等待人工、固定替代原件，新增显式跟随图片位置 [L24](issues/45-source-availability.md#L24) |
| [45.2](issues/45-source-availability.md#L14) 默认图、来源或顺序变化时固定图不漂移，动态引用仅按明确规则重新解析，失效或暂不可读的位置提供核对入口。 | 通过已存样本。解除图片安排后固定替代图仍为旧 ID，标明来源需核对，删除原件返回 409 [L25](issues/45-source-availability.md#L25) |
| [45.3](issues/45-source-availability.md#L15) 来源就绪只复核实际受影响的位置，已采用设计不改变，无自动编写、改稿或媒体启动。 | 通过。解除和重新绑定都逐次重读，所有视频安排、镜头与已存正文集合保持不变。未验证真实语义、费用与真实制作，未观测用量未知 [L26](issues/45-source-availability.md#L26) |
| [45.4](issues/45-source-availability.md#L16) 实际使用对应具体原件，等待中的未知输出不虚报引用。尚无真实产物的后续绑定单列待验。 | 已存原件通过，真实视频输出和选帧仍待下游联验。首次文件详情 0 处而预期 2 处，f4640a29e 将图片安排、固定及动态承接纳入文件用途与放弃预览 [L27](issues/45-source-availability.md#L27) |

<a id="t46"></a>
### 46 素材标识与显示代号 · 前置 [39](#t39)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [46.1](issues/46-reference-alias.md#L13) 为同名、不同成员或同图不同用途保存实际来源、所指位置、具体成员、用途和输入顺序，可从显示代号追到真实对象。 | 公开 PUT、独立 GET 核实两个林渡同一原件分别作为主体和体态参考，按镜头、participant_id、object_id、file_id、source、purpose 核对。图号取参与者展示位置，不落库 [L24](issues/46-reference-alias.md#L24) |
| [46.2](issues/46-reference-alias.md#L14) 重排候选、改名及刷新显示编号后，已选来源与使用顺序不被新编号替换，明确改序只调整所选用途。 | 首败 input_order 返回 422，加入字段后默认图已换导致纯改序又报 422。改序不重选来源，反转参与者、改成同名、刷新图号仍保留各自输入顺序和原件 [L25](issues/46-reference-alias.md#L25) |
| [46.3](issues/46-reference-alias.md#L15) 撤回或令来源失效，再加入同名同号内容，旧指向仍需核对，不按显示值补绑，也不借提示词扩大人选。 | 撤为 review，已有同名替代文件，提交缺失原件 409，提交 display_code 422。原待核对与另一用途仍在，声音中提及工程师不新增人选 [L26](issues/46-reference-alias.md#L26) |
| [46.4](issues/46-reference-alias.md#L16) 分别说明本次临时代号、接收端本地显示与供应商代号的适用范围，交付前保存业务指向，不预建画布或认定实收。 | 本镜图号仅显示，编写代号仅限当次，接收卡本地显示与供应商提交分别转换。只读对照 S10a 1e905d740 的 PromptReference.binding_id 和画布 input_order，方案无接收卡，不预建绑定，不认定实收 [L27](issues/46-reference-alias.md#L27) |

<a id="t47"></a>
### 47 文件使用与移除竞争 · 前置 [40](#t40)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [47.1](issues/47-reference-race.md#L13) 用同一原件建立多镜、不同参与者及在途使用，独立重读核对具体原件、成员、用途和仍受保护的范围。 | 部分。32 图片位置保存后文件详情首败 0 个位置，预期 1 [L24](issues/47-reference-race.md#L24) |
| [47.2](issues/47-reference-race.md#L14) 交换正式新增引用与文件移除次序，成功选用的原件不能消失，已移除或资格不符时新增失败且不落下空引用。 | 样本通过。公开上传项目 PNG、PUT 正式位置、DELETE 项目归属、独立 GET 方案与原件 [L25](issues/47-reference-race.md#L25) |
| [47.3](issues/47-reference-race.md#L15) 解除单处、改默认、重排及替换失败后核对其余使用，隐藏或在途依赖仍受保护，核不清时保留原件。 | 部分。共享原件两镜换序后仍有两处，第二镜解绑定后只余第一镜，失效原件不能替换 [L26](issues/47-reference-race.md#L26) |
| [47.4](issues/47-reference-race.md#L16) 预览、临时勾选和未知输出不新增正式使用。失败保留旧指向与保护，跨模块历史释放另交 S12b。 | 部分。--uses 临时选择位置为空，--follow 固定保留、动态等待为空、重新绑定后图片安排和动态承接各一处。未验证所有未知输出，跨模块历史释放留 S12b [L27](issues/47-reference-race.md#L27) |

<a id="t48"></a>
### 48 按设计编写图片提示词 · 前置 [05](#t05)、[32](#t32)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [48.1](issues/48-rule-image.md#L13) 在结构化设计完整时默认按设计编写，逐位置形成可编辑图片正文，重开可见采用的实际设计和制作用途。 | 公开 PUT 首败 422 extra_forbidden，浏览器初次导航超时，重跑找不到图片提示词正文。修后方案 b077878b、镜头 40c21b31 修订 11，清晨空厂固定全景，4/4 位置按要求生成可编辑草稿，只有结束图带汽笛后转身，分别加晨光后保存，回执、GET 和重开一致 [L24](issues/48-rule-image.md#L24) |
| [48.2](issues/48-rule-image.md#L14) 同镜分别写起始图、结束图、关键画面及独立图片，按对应时点选构图、造型、光影与状态，起始图不带后续转身。 | 公开 PUT 首败 422 extra_forbidden，浏览器初次导航超时，重跑找不到图片提示词正文。修后方案 b077878b、镜头 40c21b31 修订 11，清晨空厂固定全景，4/4 位置按要求生成可编辑草稿，只有结束图带汽笛后转身，分别加晨光后保存，回执、GET 和重开一致 [L24](issues/48-rule-image.md#L24) |
| [48.3](issues/48-rule-image.md#L15) 明确缺项、冲突或能力限制时说明未覆盖位置，可手改或另行选择智能编写，不伪造剧情或用占位文字报成功。 | 公开接口拒绝错镜、错拍法、错位置、错用途、外部制作及空白正文。编辑器缺起止状态、摄影方向或设计冲突时保留人工入口。图片位置暂无目标模型能力配置，完整限制、引用和智能切换待联验 [L25](issues/48-rule-image.md#L25) |
| [48.4](issues/48-rule-image.md#L16) 规则编写和默认检查无文本模型请求，不强制建立生成卡、附加视频或自动发起独立审查。 | 上游身份分析之后任务、画布、分析、导演与媒体调用计数无增量。未跑 MySQL、真实服务或阶段视频正对照 [L26](issues/48-rule-image.md#L26) |

<a id="t49"></a>
### 49 按片段编写视频提示词 · 前置 [05](#t05)、[34](#t34)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [49.1](issues/49-rule-video.md#L13) 按计划使用范围、动作顺序、运镜、节奏、对白及声音关系为两段分别编写正文，不机械复制整套专业阐述。 | 浏览器 --video-prompt 在 34 样本补两端状态和分段动作、停顿、对白。首次导航 15 秒超时，改 60 秒后缺本镜起始状态，补两端输入后保存安排成功，下一处失败为未找到视频提示词正文。新增按段编写，待联验 [L24](issues/49-rule-video.md#L24) |
| [49.2](issues/49-rule-video.md#L14) 前段完成三声敲击，余量只保持未转身状态。第二段从第三声后转身，不重播前段、漏声或多加事件。 | 对照 0–7 秒门前举手、缓推敲门三声、每声间停一秒、余量一秒保持未转身，7–12 秒接续第三声后转身，后段不重放。待联验 [L25](issues/49-rule-video.md#L25) |
| [49.3](issues/49-rule-video.md#L15) 核对明确覆盖、先后、停顿、跨段声画和已知能力限制，必要条件不足能定位具体段，未受影响的段仍可保存。 | 先留后段动作空白，检查仅前段可写。补齐后去掉后段声音检查提示，再编辑保存 [L26](issues/49-rule-video.md#L26) |
| [49.4](issues/49-rule-video.md#L16) 各段正文与依据独立重读，时长相近或同镜不会合并位置。按设计编写不调用模型或制作媒体。 | 公开 PUT 回执、独立 GET、桌面和 375px 重开、调用计数待联验。无模型 V1 同镜两段各五秒，覆盖用途、位置、拍法与空白正文反例 [L27](issues/49-rule-video.md#L27) |

<a id="t50"></a>
### 50 两类正文的素材指向 · 前置 [46](#t46)、[48](#t48)、[49](#t49)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [50.1](issues/50-prompt-inputs.md#L13) 用同一镜头分别为图片与两段视频指定素材，逐位置查看正文对应的来源、用途、顺序和实际适用参数。 | 通过。浏览器首次等待“翻窗背影”勾选超时 [L24](issues/50-prompt-inputs.md#L24) |
| [50.2](issues/50-prompt-inputs.md#L14) 同图不同作用保留各自指向，显示代号重排后仍可定位实际成员，文字、图名或相同序号不代替引用。 | 通过。V1 首次样本构造重复传 purpose，修正后首个业务失败为 422 拒绝 references [L25](issues/50-prompt-inputs.md#L25) |
| [50.3](issues/50-prompt-inputs.md#L15) 输入无效来源、重复歧义或范围外素材时说明首处错误，其他已成立的正文和配置不变。 | 通过。最初重复项错误返回 200 [L26](issues/50-prompt-inputs.md#L26) |
| [50.4](issues/50-prompt-inputs.md#L16) 保存重开后可分别编辑两类正文并查核引用，接收卡代号及真实供应商转换不提前固化。 | 通过。桌面与 375px 重开核对四处选中项和三段正文，重开后分别修改图、视频文字，逐位置核对原引用与其余正文不变 [L27](issues/50-prompt-inputs.md#L27) |

<a id="t51"></a>
### 51 素材未就绪时先写后段 · 前置 [45](#t45)、[50](#t50)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [51.1](issues/51-prompt-before-media.md#L13) 第一段素材未到但交接状态明确时先编写第二段，保留转身起点、所需承接和待满足条件，不重演第三声。 | 通过。章 96fc0cb4、方案 2fbae17e、镜 3df2906c [L26](issues/51-prompt-before-media.md#L26) |
| [51.2](issues/51-prompt-before-media.md#L14) 明确指定动态来源与尚待选帧分别呈现，后者无虚构代号、文件或已选关系。能编写与能实际提交分别判断。 | 通过。文件末帧指向前段位置，人工等待仅有 manual，正文无虚构图号或引用，后段未获准首帧，方案内不可提交制作 [L27](issues/51-prompt-before-media.md#L27) |
| [51.3](issues/51-prompt-before-media.md#L15) 用已存获准素材补齐或使来源失效，重新核对对应引用及可用性，正文原值、其他位置和人工安排保持。 | 通过已存原件样本。章 4f2bc8eb、方案 a7a91619、镜 420ab917 修订 14 [L28](issues/51-prompt-before-media.md#L28) |
| [51.4](issues/51-prompt-before-media.md#L16) 重开仍能定位待素材处，来源就绪不自动改写正文、追加智能调用或触发制作。 | 通过方案侧检查。重开可定位待选帧，绑定后提示核对输入，解除回到等待，任务与媒体计数未增。真实输出绑定和视频正向对照留待联验 [L29](issues/51-prompt-before-media.md#L29) |

<a id="t52"></a>
### 52 动态文字与展开预览 · 前置 [50](#t50)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [52.1](issues/52-dynamic-preview.md#L13) 分别查看采用时依据、存下的正文、显式动态引用及当前展开全文，只在指定位置展开，显示待解析项、具体来源、参数和长度。 | 首败为首段找不到展开预览。复验章 8ec77ed3 修订 6，桌面和 375px 重开、独立 GET 与 PUT 回执核对通过 [L24](issues/52-dynamic-preview.md#L24) |
| [52.2](issues/52-dynamic-preview.md#L14) 共同文字与固定转述并存时指出确定重复，保留有意强调和同源多处有效使用，不把已取消的旧要求再拼回。 | 首败为无重复提醒。复验章 95f97797 修订 6，固定行与同源两处引用并存，默认保留强调 [L25](issues/52-dynamic-preview.md#L25) |
| [52.3](issues/52-dynamic-preview.md#L15) 按展开结果核对次序、覆盖和模型限制。优先处理无关或确认重复内容，仍超限时交人处理，不截断关键对白、动作或人工要求。 | 首败为无手填上限。章 349686b4、方案 087a9e2e、镜 0dca1bfe 修订 6 验证移除重复后仍超 10 字符，保留两处动态引用、强调及完整对白，按展开结果复用字面覆盖与次序检查。真实供应商限制和转换待联验 [L26](issues/52-dynamic-preview.md#L26) |
| [52.4](issues/52-dynamic-preview.md#L16) 预览与取消不覆盖已采用正文，无法提交的技术问题与等待素材、需核对冲突分列，无自动智能改写。 | 无效旧场来源标为技术问题，设计冲突及 51 的素材状态单列。取消恢复原文，独立 GET 不变 [L27](issues/52-dynamic-preview.md#L27) |

<a id="t53"></a>
### 53 主动智能编写与临时代号 · 前置 [50](#t50)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [53.1](issues/53-intelligent-writing.md#L13) 主动选择智能编写时按实际用途提供必要设计、制作位置、模型要求、实际参考、当前正文、有关变化及本次建议，未选内容不外发。 | 首败为旧 direction-tasks 请求带 writing 得到 422。d4cb0290a 向 DirectionRequest 增加可选 PromptDraft，沿用 PositionPrompt 的镜头、拍法、位置、用途和有序图片，首次编写 text 可空。未选工程师声音、其他镜头与原件编号未进入受控请求 [L24](issues/53-intelligent-writing.md#L24) |
| [53.2](issues/53-intelligent-writing.md#L14) 允许重组表达或整份重写，核对最新决定、仍适用内容和声画时序。编写时检查语义并沿用相同确定性检查，不自动追加独立审查。 | b1 使用方案已有 Worker、Deep Agent、plan-writing Skill 和 read_direction_scope，成功任务 2 次文本请求、1 次工具，无追加审查。约束使用现稿、按变化与最新设计重组或重写、回报语义和时序核对，服务端共享位置与素材校验及视频模式检查 [L25](issues/53-intelligent-writing.md#L25) |
| [53.3](issues/53-intelligent-writing.md#L15) 有效临时代号还原成本次合法来源、用途和顺序，过期、未知、重复指向不明及越界代号不能正式绑定，返回可修正范围。 | 受控任务按当次随机代号列表核对顺序并还原正式引用。过期、反序、重复、未知、额外代号各 1 次，均失败、无可用候选、提示本次所需素材数及顺序，逐次重读方案不变 [L26](issues/53-intelligent-writing.md#L26) |
| [53.4](issues/53-intelligent-writing.md#L16) 候选与规则正文一样可编辑、可重读，未批准不替换既有正文。缺工具能力时说明并禁用需要工具的操作，手动及规则路径仍可用。 | 浏览器首败无智能编写入口。采用前重读无变化，候选可编辑，采用走同一 write_prompt [L27](issues/53-intelligent-writing.md#L27) |

<a id="t54"></a>
### 54 混合批次与单份重试 · 前置 [53](#t53)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [54.1](issues/54-mixed-batch.md#L13) 同批选择图片和多段视频，只把明确选中的位置交智能编写，其余按设计编写，逐份核对实际请求及受理范围。 | 浏览器首败找不到“批量编写”。修后章 ed07cdf0、方案 93227c60，图片及第 7 秒开始的后段智能编写，前段按设计编写，2 份工具查阅及 2 份生成合计 4 次文本请求，实际范围只有图片及后段 [L22](issues/54-mixed-batch.md#L22) |
| [54.2](issues/54-mixed-batch.md#L14) 对其中一份分别注入错引用、空正文及结构不合格，按位置反馈首个问题、可修范围与已完成项，不能整批报成功。 | 同一后段依次返回错误代号、空白正文和额外结构字段。首败空白正文被笼统归为结构错误，后端及浏览器均复现 [L23](issues/54-mixed-batch.md#L23) |
| [54.3](issues/54-mixed-batch.md#L15) 只重试所选失败项，其他有效正文、素材指向和参数不重建，已完成部分可保存并重开。 | 首败无单份重试，后段修正后 1c78990c、4d1d26e7 三次重试均只外发后段。接着缺少批次内保存，等待 PUT 时页面已关闭 [L24](issues/54-mixed-batch.md#L24) |
| [54.4](issues/54-mixed-batch.md#L16) 按实际请求计量，同次处理多份不能重复计费，某份失败不暗中改变编写方式或扩大下一次授权。 | 首次将方案累计请求当成单任务请求，断言 14 与 2 不符。修为逐任务 stages 计量，方案累计另对照提供方请求。未验证真实语义和费用，未观测用量未知，单票未运行 MySQL、阶段正向视频对照或全量回归 [L25](issues/54-mixed-batch.md#L25) |

<a id="t55"></a>
### 55 手动编辑与撤销 · 前置 [50](#t50)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [55.1](issues/55-manual-prompt.md#L13) 首次直接编辑分镜生成的视频提示词时提示可能偏离拍法，提供返回设计的路径，仍允许继续手工微调。 | 通过。视频开始编辑即显示风险和返回本镜设计的链接，核对本镜锚点，仍可继续微调 [L22](issues/55-manual-prompt.md#L22) |
| [55.2](issues/55-manual-prompt.md#L14) 取消、保存、撤销分别核对当前整份正文，撤销能找回修改前有效内容，不凭字数评估修改性质。 | 通过本页一次撤销。首次图片取消按钮等待超时，补齐后合成章 4209e1a6 修订 10 通过。无字数及作者分流，智能既有稿待联验 [L23](issues/55-manual-prompt.md#L23) |
| [55.3](issues/55-manual-prompt.md#L15) 只编辑当前用途和位置，重开核对其他图片、前后段、素材指向与参数未被连带覆盖，不反写镜头或共同设计。 | 通过。章 c595026c、方案 f9ec2b29、镜 f0bf53dd 修订 12 [L24](issues/55-manual-prompt.md#L24) |
| [55.4](issues/55-manual-prompt.md#L16) 直接编辑及撤销不调用模型判断哪些句子由人写过，不隐式重写其他正文。 | 通过受控计数。准备后模型、媒体请求、任务及画布无增量 [L25](issues/55-manual-prompt.md#L25) |

<a id="t56"></a>
### 56 已有正文全文核对 · 前置 [53](#t53)、[55](#t55)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [56.1](issues/56-full-text-adoption.md#L13) 分别对规则、智能和人工已有正文请求更新，通过公共差异核对查看新旧全文、变化原因、适用设计和当前选择。 | 共用 TextComparison 展示位置、设计、修改原因、前后全文和当前选择。智能候选首次缺少正文全文核对，3 秒超时，加入后重跑通过 [L22](issues/56-full-text-adoption.md#L22) |
| [56.2](issues/56-full-text-adoption.md#L14) 一份正文对应一个制作位置，可逐份保留、采用、编辑候选再采用或批量确认所选整份，不能自动按句拼接。 | 首次混合批量找不到按设计重新编写。增加入口后按稳定位置选择整份，选中后改稿会取消旧选择 [L23](issues/56-full-text-adoption.md#L23) |
| [56.3](issues/56-full-text-adoption.md#L15) 切换编写方式、少量手改与整段重写均需同样核对，不按作者、改动量或是否人工修改分流。 | 受控图片智能候选修改后单份采用，再人工整段改写。第一段视频追加柔光后改按设计重写，第二段视频智能候选编辑后采用 [L24](issues/56-full-text-adoption.md#L24) |
| [56.4](issues/56-full-text-adoption.md#L16) 拒绝或取消后原稿与无关引用不变，采用后重读为确认内容，不暗中拼回旧要求，也不购买下一次生成。 | 两次明确授权智能编写共观测四次受控提供方请求，确认不再外发，未增加媒体调用或画布。阶段视频正对照另验 [L25](issues/56-full-text-adoption.md#L25) |

<a id="t57"></a>
### 57 按设计变化定位更新范围 · 前置 [52](#t52)、[56](#t56)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [57.1](issues/57-design-impact.md#L13) 仅改第三声之后的声音，按实际采用依据列出受影响场次、镜头、拍法、片段和具体用途，未使用该声音的起始图不在更新范围。 | 样本通过。仅改第三声后声音时首败在动态引用未变导致清单未出现 [L22](issues/57-design-impact.md#L22) |
| [57.2](issues/57-design-impact.md#L14) 同一动态文字被两场使用时，显示修改前后实际展开差异、未选处潜在影响和已确认局部例外。 | 样本通过。首次更改摄影方向看不到范围，补充双快照展开后通过 [L23](issues/57-design-impact.md#L23) |
| [57.3](issues/57-design-impact.md#L15) 共同要求变化不直接改写人工正文，取消或改回原值后保留有效成果，依据未变的例外不重复提醒。 | 摄影方向改回原值后清单消失，取消重写未改变重读结果。已确认例外仅展示该次展开差异，不请求再次确认 [L24](issues/57-design-impact.md#L24) |
| [57.4](issues/57-design-impact.md#L16) 主动更新只作用于获准位置，不判断自然语言逐句归属，不为识别改动范围另调模型。未选位置和参数保持。 | 第二场单份采用后修订 13，另外两份正文和依据、全部图片位置重读不变。未分析自然语言归属。未验证真实语义、费用及实际模型，未观测用量未知，阶段视频正对照另计 [L25](issues/57-design-impact.md#L25) |

<a id="t58"></a>
### 58 过期候选与独立采用 · 前置 [54](#t54)、[57](#t57)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [58.1](issues/58-stale-candidates.md#L13) 编写过程中分别修改现有正文、实际采用设计、素材或模型输入，返回时可对照发起依据、当前内容和候选。 | 受控样本通过。最初未等外发就改稿，等候第二份候选超时，轮询初版也未处理空请求列表 [L22](issues/58-stale-candidates.md#L22) |
| [58.2](issues/58-stale-candidates.md#L14) 旧确认不能覆盖当前值，需要重新决定的位置明确标出。无关章节时间变化不作废独立候选。 | 原页面只有全方案提示，等待图片“依据已变，请重新决定”超时。9d2cda02a 改按镜头、拍法、用途和位置核对当前输入 [L23](issues/58-stale-candidates.md#L23) |
| [58.3](issues/58-stale-candidates.md#L15) 同批含过期、失败及仍有效三类候选，保留有效结果，可单独采用或拒绝，各位置回执与重读一致。 | 方案 fd3a5a34。第一批两份智能各外发 2 次，零请求的前段按设计编写，后段错误素材代号失败 [L24](issues/58-stale-candidates.md#L24) |
| [58.4](issues/58-stale-candidates.md#L16) 重开后人工例外、有效文字和真实引用仍在，拒绝或重复旧答复不复活已撤下内容。 | 另一会话重开并重读确认人工稿、前段文字和已存素材。随后逐次拒绝候选并刷新设计进度，修订 15 仍保留人工稿且撤下引用未恢复，画布与媒体计数无增量 [L25](issues/58-stale-candidates.md#L25) |

<a id="t59"></a>
### 59 单份与连续片段主动审查 · 前置 [43](#t43)、[51](#t51)、[52](#t52)、[53](#t53)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [59.1](issues/59-prompt-review.md#L13) 对按设计和智能两类正文分别主动审查单份与连续片段，核对独立上下文中的适用设计、相邻要求、具体引用及能力条件。 | 受控部分通过。首败为公开任务接口 422，复验曾在删引用后提交旧修订遇 409，调整到有效方案后通过 [L24](issues/59-prompt-review.md#L24) |
| [59.2](issues/59-prompt-review.md#L14) 注入漏击、提前转身、引用错位、越界、跨段重复、承接跳变及声音断裂，逐项给出实际发现的位置、依据与影响。 | 受控通过。注入两声就转身、第八秒补敲、走廊跳变与断音，回显漏击、提前转身、越界、跨段重复、承接跳变、声音断裂 [L25](issues/59-prompt-review.md#L25) |
| [59.3](issues/59-prompt-review.md#L15) 分清无效技术输入、必要素材未到、设计冲突及主观优化。无效输入不标可提交，未做可选审查不能单独阻断。 | 受控通过。混合授权、重复、空列表与空白正文拒绝，越界序号或位置无结果 [L26](issues/59-prompt-review.md#L26) |
| [59.4](issues/59-prompt-review.md#L16) 表达问题定位正文，引用问题落到具体来源，规划、镜头、专业或剧本问题回所属层。审查不擅自改稿或改上游。 | 受控通过。回执分别落到正文、引用、规划、镜头、专业和剧本，无写入按钮 [L27](issues/59-prompt-review.md#L27) |

<a id="t60"></a>
### 60 提示词有限修正 · 前置 [27](#t27)、[56](#t56)、[59](#t59)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [60.1](issues/60-prompt-repair.md#L13) 只对批准的表达或引用问题给出修正候选，复核原错误、相邻片段及新增阻断，采用前比较整份正文。 | 受控通过。首个合法请求 422，浏览器首次等待授权按钮超时 [L26](issues/60-prompt-repair.md#L26) [L33](issues/60-prompt-repair.md#L33) |
| [60.2](issues/60-prompt-repair.md#L14) 同一问题默认一次，取得有效新依据或实质进展且授权、额度、复查余量均允许才再试一次，切换方式或重启不重置。 | 部分。相同审查与序号另发请求返回 409 [L27](issues/60-prompt-repair.md#L27) [L34](issues/60-prompt-repair.md#L34) |
| [60.3](issues/60-prompt-repair.md#L15) 故意让修正引入新错、无进展、需创作者决定或超限，及时停止并保留原可用稿与诊断，无额外结束确认。 | 受控验证新增阻断、无进展、创作者决定与两次停止。新增错误首次仅回数量，修后列出所属层、位置、依据与影响 [L28](issues/60-prompt-repair.md#L28) [L35](issues/60-prompt-repair.md#L35) |
| [60.4](issues/60-prompt-repair.md#L16) 分别统计发现、实际解决、仍存和新增问题，设计错误交还所属层，受阻不计修复成功，独立有效正文全部保留。 | 受控样本按单项授权核算，新增阻断即使返回 resolved 为真仍计解决 0，保留原稿，另列新增。设计冲突由原审查报告指向所属层，不改变上游。原方案全部正文与引用通过公开重读比对，未覆盖多项并行修正 [L29](issues/60-prompt-repair.md#L29) |

<a id="t61"></a>
### 61 同批镜头对照两种编写方式 · 前置 [58](#t58)、[60](#t60)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [61.1](issues/61-writing-comparison.md#L13) 固定相同镜头、范围、参考、能力和人工决定，先运行按设计编写，再运行获准的受控智能和混合批次，记录各位置实际方式。 | 固定同镜、同方案修订、相同已选素材与模型能力。按独立姿态图、0–7 秒、7–12 秒排列，三批分别为全规则、全智能、智能／规则／智能 [L24](issues/61-writing-comparison.md#L24) |
| [61.2](issues/61-writing-comparison.md#L14) 列明规则可独立完成数、总数及缺项原因。双方对照设计保留、动作与对白覆盖、时序、承接、引用、展开长度、人工调整及返工量。 | 规则在本批可独立给出 3/3 份可编辑文字，无缺稿。静图姿态特写、摄影机全程跟拍，不含后续敲门和转身 [L25](issues/61-writing-comparison.md#L25) |
| [61.3](issues/61-writing-comparison.md#L15) 用同批正确与错误样本分别评估生成、主动审查和有限修正，列出误报漏报、残留与新增阻断，关键明确要求正确、独立有效结果全部保留。 | 独立双人照正误对照沿用同一镜头、同一对引用、同一建议。图1桌右老年、图2桌左青年，反例仅将图2错写成桌右老年 [L26](issues/61-writing-comparison.md#L26) |
| [61.4](issues/61-writing-comparison.md#L16) 核对请求、工具次数、已知用量、耗时与可核实费用，未知不填零。规则路径无额外智能调用，受控处理不抵真实质量。 | 修复后方案 8ac3989d 修订 10，暂停领取时三份受理 200/200/200，混合两份受理 200/200，两批各另发一次同位置新请求 409 task_target_busy。恢复领取后浏览器提供方实收 0/6/4，查阅 0/3/2，每份智能位置均有一次实际工具反馈。回环计数非真实 token，未观测用量未知，无可核实费用，真实质量未验证 [L27](issues/61-writing-comparison.md#L27) |

<a id="t62"></a>
### 62 拆合后的成果迁移 · 前置 [23](#t23)、[24](#t24)、[37](#t37)、[40](#t40)、[54](#t54)、[55](#t55)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [62.1](issues/62-migration-preview.md#L13) 给含片段、两种拍法、参考、人工正文、在途任务及待办的镜头分别拆分与合并，预览新旧镜头、动作、参与者、配置和成果的对应。 | 首败找不到“制作成果对应”，补预览后仍看不到已排队编写任务。增加方案在途任务查询，打开预览时按章节筛选回执 [L26](issues/62-migration-preview.md#L26) |
| [62.2](issues/62-migration-preview.md#L14) 只迁移有明确完整对应的成果，合镜可保留多个片段。局部闪光、冲突参考及跨切点正文无法安全分配时留给人核对。 | 首次合镜主片段实得 0，浏览器因单次交接及替身只在前镜返回 409。修后按前后范围对应，备选仍可切换，合镜两段保持原配置、时长和接点 [L27](issues/62-migration-preview.md#L27) |
| [62.3](issues/62-migration-preview.md#L15) 取消和保存失败保留原安排与有效使用。确认后核对次数、时长、输入和任务归属，不自动拼片、改写人工正文或重发任务。 | 取消拆合后原方案未变；尝试复用退役镜头编号返回 409，独立重读未变。确认后原任务仍排队且回执归属相同，整组受控批次 10 次文本请求，拆合不重发 [L28](issues/62-migration-preview.md#L28) |
| [62.4](issues/62-migration-preview.md#L16) 已有可查消费关系时列明素材、帧、历史及使用影响，缺真实关系时单列待验，不据拟交付内容修改画布。 | 当前项目图片有效使用由文件详情 plan_locations 重读，取消不改变，确认后无原镜使用。历史只供回看，不增加有效使用。实际交付后的素材消费、选帧和历史使用关系尚无真实样本，单列待联验 [L29](issues/62-migration-preview.md#L29) |

<a id="t63"></a>
### 63 交付前主动同步剧本 · 前置 [08](#t08)、[62](#t62)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [63.1](issues/63-script-update.md#L13) 正式剧本另存后，从原方案重开仍能继续旧稿。首次交付前主动同步才预览新版分场、动作、对白、参与者及设计变化。 | 受控通过。公开 PATCH 增加夜场，重开仍读到完整旧方案，主动预览才进入换稿 [L22](issues/63-script-update.md#L22) |
| [63.2](issues/63-script-update.md#L14) 对包含拆合、参与者改派和受保护对白变更的新版，逐处列出对镜头、制作位置、引用、任务和等待授权的影响。 | 首轮预览未列视频制作位置和手写正文，仍在的智能编写被标成位置已移除。V1 同句换人只见原句 [L23](issues/63-script-update.md#L23) |
| [63.3](issues/63-script-update.md#L15) 按稳定对应保留仍成立的内容，未明位置待决定。取消或失败时方案、引用和执行依据不混用两稿。 | 受控通过。旧修订及旧章版本确认分别 409，取消后旧稿与文件使用不变 [L24](issues/63-script-update.md#L24) |
| [63.4](issues/63-script-update.md#L16) 成功后从公开入口重读实际采用版本及剩余问题。真实部分或首次交付后整套剧本固定、换稿另建的行为留 S09b 联验。 | 公开独立重读采用版本和剩余核对项。首次与部分交付后整套剧本固定、换稿另建待 S09b，未创建画布、卡片或媒体 [L25](issues/63-script-update.md#L25) |

<a id="t64"></a>
### 64 复用正式分镜新建方案 · 前置 [13](#t13)、[37](#t37)、[50](#t50)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [64.1](issues/64-copy-plan.md#L13) 从已有方案选择部分正式分镜和仍适用的片段规划建立副本，预览目标剧本对应及资产资格，未选拍法不自动带入。 | 样本通过。POST 方案 /copies 可选 preview=true，只核对不落库，正式创建再次校验 [L24](issues/64-copy-plan.md#L24) |
| [64.2](issues/64-copy-plan.md#L14) 副本中确认镜头、位置和真实使用独立保存，未决候选、在途任务及未用授权不复制，实际正文和画布局部成果不自动带入。 | 样本通过。五个图片及外部位置重读，已写正文排除 [L25](issues/64-copy-plan.md#L25) |
| [64.3](issues/64-copy-plan.md#L15) 分别修改副本与来源，再放弃允许放弃的来源，另一方案有效成果及其共享文件仍可查，不反向同步。 | 样本通过。副本改为特写，来源独立解除参与者用图，释放来源编辑权后按 discard-preview 放弃，来源 404，副本重读不变，文件只有副本对应镜头的一处真实使用，删除返回 409 [L26](issues/64-copy-plan.md#L26) |
| [64.4](issues/64-copy-plan.md#L16) 复制、核对和重开不触发模型、媒体或画布任务，引用资格不足时指出受影响位置，不伪造来源。 | 样本通过。首次构造反例被原编辑校验拒绝，改用原先已固定且场次选图后来改变的真实位置。真实费用未验证，未观测用量未知 [L27](issues/64-copy-plan.md#L27) |

<a id="t65"></a>
### 65 保存中续编与暂存恢复 · 前置 [55](#t55)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [65.1](issues/65-draft-recovery.md#L13) 在镜头及视频正文保存途中继续编辑，交错送达前后两次回执，每次只结清所对应的输入，最新修改仍可恢复。 | 已验。首轮页面关闭使待收回执报错，保留等待错误后复现镜头创作意图和视频正文分别被禁用，fill 均超时 [L22](issues/65-draft-recovery.md#L22) |
| [65.2](issues/65-draft-recovery.md#L14) 模拟网络中断、浏览器暂存失败与重开，分清后端已存、未存文字与待核对内容，失败可见且不误报成功。 | 已验样本。两处恢复按钮修前分别超时，修后重开先展示正式稿，待核对内容需主动恢复 [L23](issues/65-draft-recovery.md#L23) |
| [65.3](issues/65-draft-recovery.md#L15) 按实际主体、租户、方案和位置隔离暂存，另一获准会话只能重读正式可见内容，旧暂存不自动覆盖新正式稿。 | 部分。另一独立浏览器未见未存文字，接管及重开不自动覆盖新稿，第二段和图片正文经独立重读 [L24](issues/65-draft-recovery.md#L24) |
| [65.4](issues/65-draft-recovery.md#L16) 滚动、预览、临时勾选及取消不冒充内容修改或阻止离开，恢复不自动购买生成。 | 部分。取消及重新进入、素材勾选与手动保存无额外任务、分析、方向或媒体请求，画布列表不变 [L25](issues/65-draft-recovery.md#L25) |

<a id="t66"></a>
### 66 问题、任务与长场次定位 · 前置 [29](#t29)、[65](#t65)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [66.1](issues/66-resume-navigation.md#L13) 在长场次中从章节、问题、任务及待办分别返回，优先定位到目标镜头、缺失剧本位置、对应片段或最后有效草案。 | 部分通过。章 275a925b，方案 815628ae，重排前第二镜移到第 20 镜，从章节未交付成果定位，原意图门边等待2 保留 [L24](issues/66-resume-navigation.md#L24) |
| [66.2](issues/66-resume-navigation.md#L14) 对等待答复、暂停、候选、局部失败及已完成状态重开，能看清已保存项、最近审查范围、余留工作和下一步。 | 部分通过。任务定位保留原有草案、审查范围、已采用和待核对数量、候选、暂缓、拒绝与后续操作。等待和局部失败的既有证据分别见 29、67，未重验所有中断状态，未覆盖全部人工取舍或不同权限重开 [L25](issues/66-resume-navigation.md#L25) |
| [66.3](issues/66-resume-navigation.md#L15) 定位后查看邻镜、返回及恢复未存输入，不丢当前选择，目标已变化时核对真实对应，不按镜号跳错位置。 | 部分通过。配套待办勾选两项，填写保留原有动作，定位第二镜，看上一镜并返回，仍可按原选择和理由拒绝 [L26](issues/66-resume-navigation.md#L26) |
| [66.4](issues/66-resume-navigation.md#L16) 重开不重跑成功任务、不自动答复或追加授权，已拒绝、暂缓及需人工取舍的项目与原回执一致。 | 部分通过。编写样例首次定位通过后总调用 8 与预期 4 不符。真实语义和费用未验证，未观测用量未知 [L27](issues/66-resume-navigation.md#L27) |

<a id="t67"></a>
### 67 未交付成果与进度 · 前置 [13](#t13)、[51](#t51)、[54](#t54)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [67.1](issues/67-progress.md#L13) 分别在仅完成设计、已有规划、单份正文失败、必要素材待定、外部制作和已有合法素材时保存并重开。 | 手动路径通过。最初只读列表固定为零，设计进度没有未交付明细，且在第二窗口禁用 [L24](issues/67-progress.md#L24) [L27](issues/67-progress.md#L27) [L31](issues/67-progress.md#L31) |
| [67.2](issues/67-progress.md#L14) 按实际镜头及用途展示有效结果、缺口和下一步，失败项保留可用配置和其他正文，待素材不冒充可执行。 | 手动路径通过。最初只读列表固定为零，设计进度没有未交付明细，且在第二窗口禁用 [L24](issues/67-progress.md#L24) [L32](issues/67-progress.md#L32) |
| [67.3](issues/67-progress.md#L15) 已完成分镜与已交付的场次数分别核对，并可查具体镜头，关键冲突留在方案，未交付成果可继续，不用占位正文或任务成功数代替进度。 | 分镜侧通过。首败列表 undefined、API KeyError，继而浏览器等待 1 场超时 [L25](issues/67-progress.md#L25) [L33](issues/67-progress.md#L33) |
| [67.4](issues/67-progress.md#L16) 补齐一处后重读只更新相关位置，单纯看进度不发起额外审查、预建画布或生成卡。 | 动态承接通过。首轮缺少 0–7 秒一段的进度 [L26](issues/67-progress.md#L26) [L27](issues/67-progress.md#L27) [L34](issues/67-progress.md#L34) |

<a id="t68"></a>
### 68 分批交付准备与共同影响 · 前置 [08](#t08)、[19](#t19)、[57](#t57)、[67](#t67)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [68.1](issues/68-delivery-scope.md#L13) 二十场中只选第 1、3、5、8 场设计，再选第 1、3 场准备交付。第 5、8 场原结果仍可继续，查阅其他场不扩大可写范围。 | A-03 样本通过。二十场正式剧本用公开 PUT 建第 1、3、5、8 场手写镜头，浏览器仅查阅 2，拟交 1、3 [L24](issues/68-delivery-scope.md#L24) |
| [68.2](issues/68-delivery-scope.md#L14) 同时设置等待、关键冲突及独立已完成镜头，按仅设计、带规划、已有正文和缺项列出实际可交范围及所需条件。 | H-05 首败只列第 1、3 场仅设计，漏报第 3 场等待。ec1a47133 复用承接说明与连续性引用，按实际承担关系区分遗漏锚点和冲突 [L25](issues/68-delivery-scope.md#L25) |
| [68.3](issues/68-delivery-scope.md#L15) 截断一个跨场动作，再仅选共用动态设计的第 2 场，显示对第 1 场有效输入、对应范围和局部例外的影响。 | H-06 首败三秒内不存在交付准备预览。显示第 1 场穿过门框和第 2 场推向远处后通过 [L26](issues/68-delivery-scope.md#L26) |
| [68.4](issues/68-delivery-scope.md#L16) 不能单独成立时允许缩小、取消或另取扩大授权。预览不修改未选内容，不写画布或临时调用模型补齐成果。 | 截断镜头不纳入，沿用拟交付勾选缩小或重新选择，扩大授权须另行取得。取消后勾选清空，重读方案不变。真实语义和费用未验证，未观测用量未知 [L27](issues/68-delivery-scope.md#L27) |

<a id="t69"></a>
### 69 缩小范围与退出保护 · 前置 [62](#t62)、[67](#t67)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [69.1](issues/69-retire-range.md#L13) 缩小范围、删除一镜及放弃未交付方案前，显示受影响的未交付内容、人工文字、在途任务、待办及真实使用。 | 删除镜头、移出第 1 场、放弃拍摄方案依次首败，分别等不到受影响的未交付成果。复用原拆合明细核对人工声画、拍法、位置、正文、待办和使用 [L24](issues/69-retire-range.md#L24) |
| [69.2](issues/69-retire-range.md#L14) 取消后重开仍有原对应。确认后只调整批准范围，其他方案、已保存的独立成果及共享文件不受影响。 | 取消后重读未变。移出保存空范围、关窗重开再纳入 mill，镜头、图片安排、视频安排和正文逐项一致 [L25](issues/69-retire-range.md#L25) |
| [69.3](issues/69-retire-range.md#L15) 已有独立试拍画布时核对原归属和内容保持，方案移除镜头不隐含撤下已交付项，不能接管自由画布。 | 以已有 S08 独立试拍入口作为合成前置。章节 6756dac0，方案 640460a8 修订 16，镜头 27bcb737 [L26](issues/69-retire-range.md#L26) |
| [69.4](issues/69-retire-range.md#L16) 回到未完成位置能查剩余任务与结果，真正配对、卡片变动、成对删除和历史释放分别留后续联验。 | 重开核对在原位置保留的制作结果。任务定位与继续沿用 66、67 已有证据 [L27](issues/69-retire-range.md#L27) |

<a id="t70"></a>
### 70 窗口接管与旧答复 · 前置 [28](#t28)、[65](#t65)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [70.1](issues/70-editor-takeover.md#L13) 两个窗口同时竞争同一方案编辑权，服务端只接受一个当前编辑处，方案与画布的编辑资格分开核对。 | 部分。两个新浏览器上下文用同一所见版本并发点击接管，回执仅一方 writable，落选方提交 409。未实测已存在画布的编辑资格互斥，不将列表不变当成双向验证 [L24](issues/70-editor-takeover.md#L24) |
| [70.2](issues/70-editor-takeover.md#L14) 原窗口停止自动保存，迟到的旧写入和旧问题答复均不覆盖当前内容，允许核对的未存文字仍能找回。 | 已验样本。暂停原窗口真实方案名称自动 PUT，确认失权后放行，409 [L25](issues/70-editor-takeover.md#L25) |
| [70.3](issues/70-editor-takeover.md#L15) 在受理后接管并送回原任务结果，仍可查原发起人、依据、进度与消耗，接管不转移他人未用授权或擅自取消任务。 | 部分。提供方收到声音修正复查后阻塞，在接管后手改同镜声音再释放，首次任务 8f7ef561 进度 0 而非 100，隔离库诊断 failed、task_access_denied [L26](issues/70-editor-takeover.md#L26) |
| [70.4](issues/70-editor-takeover.md#L16) 交换接管、答复、保存与返回次序，从独立会话核对正式内容、候选及待办归属，未出现双写或跨方案混用。 | 手改先行后，即使获胜方换当前修订采用过期候选仍 409，独立重读保留人工雨声。另一方案用自身有效凭据提交来源方案答复 409，重读无变化 [L27](issues/70-editor-takeover.md#L27) [L28](issues/70-editor-takeover.md#L28) |

<a id="t71"></a>
### 71 执行中撤权与隔离 · 前置 [15](#t15)、[53](#t53)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [71.1](issues/71-access-change.md#L13) 在发起、受理、资料补查、实际外发、恢复和采用之间分别撤回权限，逐次核对真实主体及所需项目、资料和文件资格。 | 只读成员发起返回 403，授权受理后撤操作资格，领取失败并返回 task_access_denied。恢复资格重放原请求仍是原任务，再调度无新增外发 [L24](issues/71-access-change.md#L24) |
| [71.2](issues/71-access-change.md#L14) 换受控用户、项目和租户查同一任务、候选、引用与暂存，越界不可查、不可提交，不暴露受限内容。 | 切换到另一项目的成员、同名异租户成员、只获另一项目授权的原成员。原任务结果、方案与采用分别拒绝，错误无清晨正文和候选画面。未验证真实多账号 [L25](issues/71-access-change.md#L25) |
| [71.3](issues/71-access-change.md#L15) 撤权后的未发请求不送出，已发回执和费用有据可查，失权或过期候选不得落地，仍有效的正式内容和使用受保护。 | 初始用例无图片，在 173f660e1 上 1 过。只读时采用返回 403。真实模型、语义和费用未验证，未观测用量未知 [L26](issues/71-access-change.md#L26) |
| [71.4](issues/71-access-change.md#L16) 核对公开拒绝结果、工具反馈、实际外发和获准会话重读。重新获权也不自动授予旧请求，受控主体不抵真实多账号验证。 | 初始用例无图片，在 173f660e1 上 1 过。只读时采用返回 403。真实模型、语义和费用未验证，未观测用量未知 [L26](issues/71-access-change.md#L26) |

<a id="t72"></a>
### 72 重复操作与未知回执 · 前置 [18](#t18)、[28](#t28)、[54](#t54)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [72.1](issues/72-operation-replay.md#L13) 逐项对批量启动、候选采用、拆合、单份重试和主动编写模拟双击和网络回执丢失，同一次同内容只生效一次。 | 拆镜首败 409/200/409/409。原镜已撤下，旧修订不能取回刚生效的结果 [L22](issues/72-operation-replay.md#L22) [L23](issues/72-operation-replay.md#L23) [L24](issues/72-operation-replay.md#L24) |
| [72.2](issues/72-operation-replay.md#L14) 用同一次操作提交不同范围、不同正文或新决定，旧确认不能重放，原成果和真实引用保持一致。 | 拆镜首败 409/200/409/409。原镜已撤下，旧修订不能取回刚生效的结果 [L22](issues/72-operation-replay.md#L22) [L23](issues/72-operation-replay.md#L23) [L24](issues/72-operation-replay.md#L24) |
| [72.3](issues/72-operation-replay.md#L15) 未知外发先核对原受理和可查回执，不能确定时保持待核实，不重发、不把未知消耗记零。 | 回环提供方在分镜第二次请求断开，首次换请求号仍 200。对已失败且 chapter_request_unknown 的相同分镜输入阻止再次受理，原号仍查原回执。未知阻断按同一输入判定，未覆盖全部等待前场组合 [L25](issues/72-operation-replay.md#L25) |
| [72.4](issues/72-operation-replay.md#L16) 对照实际请求、业务结果及重开进度，成功项不重建、已撤下内容不复活，无重复执行或重复计费。 | 方案 105e3e08，图片与后段主动编写、三次仅后段重试、三份保存共 8 组均 200/200/200/409。改正文拒绝，独立窗口重读图片正文、引用及位置不变，修订 13 [L24](issues/72-operation-replay.md#L24) [L25](issues/72-operation-replay.md#L25) |

<a id="t73"></a>
### 73 唤醒与撤销竞争 · 前置 [19](#t19)、[20](#t20)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [73.1](issues/73-wait-race.md#L13) 分别让前场完成先于和晚于撤销，并同时发送重复通知，核对各次有效授权及下游实际启动次数。 | 通过。单前场开门场景 [L24](issues/73-wait-race.md#L24) |
| [73.2](issues/73-wait-race.md#L14) 交换前场状态改变、说明保存、唤醒与取消先后，只有真实依据、发起人资格和额度仍有效时最多启动一次。 | 部分通过。手动保存导演说明使原等待失效。受控成员，未验证真实账号 [L25](issues/73-wait-race.md#L25) |
| [73.3](issues/73-wait-race.md#L15) 撤销单场、撤回全部未启动工作及等待失效仅作用于匹配范围，不误停独立工作，已受理任务仍可追查。 | 通过。浏览器 --wait --withdraw 首败缺批量入口 [L26](issues/73-wait-race.md#L26) |
| [73.4](issues/73-wait-race.md#L16) 缺两个必要前场时即使同时完成也不转为自动串联。回读等待原因、剩余条件及下一步与受控实收一致。 | 通过。缺钥匙和伤势时 409，无等待任务 [L27](issues/73-wait-race.md#L27) |

<a id="t74"></a>
### 74 手改、换模与迟到结果 · 前置 [29](#t29)、[36](#t36)、[43](#t43)、[58](#t58)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [74.1](issues/74-late-changes.md#L13) 在分镜、局部规划和正文编写期间分别手改、换模、改人选或相关引用，交换新旧结果及回执的到达顺序。 | 在敲门三段接点规划实收后把三个实际位置从 video 换到同能力 other。在分镜审查实收后写入首段正文，随后在首段编写实收后手改同一位置 [L22](issues/74-late-changes.md#L22) |
| [74.2](issues/74-late-changes.md#L14) 对照受理时依据与当前实际采用条件，只复查有真实依赖的位置，未用到变化的独立成果仍能采用。 | 初跑 b65e510c 换模后旧接点写回 409，但原任务只报“任务执行资格已失效”。扩展用例 e44f9ce0 同样丢失未用到该正文的分镜 [L23](issues/74-late-changes.md#L23) |
| [74.3](issues/74-late-changes.md#L15) 旧结果无可靠对应或当前已无资格时不能替换新稿、复活撤下项或计为正式采用，保留获准查看的原任务诊断。 | e3e、82641765、52f99500 三项候选都可独立重读。实收是“举手敲两声”和 other，人工改为“两声分明，保留停顿”，旧确认 409，重读保留新决定 [L24](issues/74-late-changes.md#L24) |
| [74.4](issues/74-late-changes.md#L16) 重开核对用户决定、候选、参数、用图和费用回执，明确的有效新决定不被旧结果冲掉。 | e3e、82641765、52f99500 三项候选都可独立重读。实收是“举手敲两声”和 other，人工改为“两声分明，保留停顿”，旧确认 409，重读保留新决定 [L24](issues/74-late-changes.md#L24) |

<a id="t75"></a>
### 75 多场争用额度与 Worker 接管 · 前置 [19](#t19)、[29](#t29)、[60](#t60)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [75.1](issues/75-budget-race.md#L13) 多场同时争用有限剩余额度，分批、委派、重试、分镜与正文修正及必要复查共同受原总额和适用分项限制。 | 部分。首次两场交错，串行答复队列收到另一场的工具请求，响应格式错误并产生未知回执 [L26](issues/75-budget-race.md#L26) |
| [75.2](issues/75-budget-race.md#L14) 中断后由另一 Worker 接管，只允许一个推进方，核实检查点、已用次数、待核实请求及余额，不重跑已成功工作。 | 通过所列交错。test_mixed_action_batches 在 call-4 中断后取回首镜与待做 [2,3]，截断只续 [2]、[3]，累计 7 次请求、1 次工具 [L27](issues/75-budget-race.md#L27) |
| [75.3](issues/75-budget-race.md#L15) 对照调用实收、工具回执及停止原因，修正次数不重置，预留必要检查余量，额度不足不超发，模型容量不充当授权。 | 同批换请求号和补声描述首次仍 200，修后 409。操作根锁保护查阅后的提交、已知细化分组及独立复查请求数，逐次外发仍核对实际输入输出。未验证动态增加细化组时所有余量组合、未验证真实语义同义识别 [L28](issues/75-budget-race.md#L28) [L33](issues/75-budget-race.md#L33) |
| [75.4](issues/75-budget-race.md#L16) 未知用量或费用单列，追加须重新授权。触限、停滞或人工取舍后可重读独立有效结果，不追加结束确认。 | 浏览器观察初次变量作用域错误，修正观察后 5 项请求皆缺编号。修后两项同批编写、同一位置三次重试沿用同一非空编号，规则位置本地生成，合并复跑章 62aa99b9、方案 07e86ce5，独立窗口重读修订 13 [L29](issues/75-budget-race.md#L29) |

<a id="t76"></a>
### 76 结构变化与保存失败 · 前置 [47](#t47)、[63](#t63)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [76.1](issues/76-atomic-changes.md#L13) 拆合、同步新版及真实选图分别与保存失败、解除使用和移除原件交错，按相反次序复验，记录各自正式回执。 | 部分。MySQL 上传合成 PNG，两镜同图后解除第二镜，再以两线程交错选新图与移除项目归属 [L22](issues/76-atomic-changes.md#L22) |
| [76.2](issues/76-atomic-changes.md#L14) 成功后同一组镜头、片段、采用结果和引用一致可查。失败保留旧稿、原剧本依据和文件使用，不混合新旧关系。 | 样本通过。拆后旧镜选图在 MySQL 首败 200，合并不连续片段后旧镜视频保存 SQLite 首败 200 [L23](issues/76-atomic-changes.md#L23) |
| [76.3](issues/76-atomic-changes.md#L15) 对同时存在的隐藏、共享与在途使用逐项核对，解除一处不能误释放原件，核不清时继续保护。 | 部分。旧镜撤下后另一镜仍保护原件，换稿后解除一处仍有合镜一处使用，原件删除和项目归属移除均 409。沿用 47 限制，无权查看、在途任务与共享原件未同时合样，核不清时的故障保护及独立 S12a 使用记录仍待联验 [L24](issues/76-atomic-changes.md#L24) |
| [76.4](issues/76-atomic-changes.md#L16) 独立获准会话重读确认无悬空指向、半套迁移或重复采用。独立有效工作仍可保存，后续历史释放不在本票核销。 | 部分。独立 httpx 会话以同一合成身份读取正式方案与文件位置，失败后无改写，重放无重复拆合，独立选图和解除仍可保存。未覆盖另一成员及所有采用变体 [L25](issues/76-atomic-changes.md#L25) |

<a id="t77"></a>
### 77 宽屏与低高度二十组 · 前置 [36](#t36)、[58](#t58)、[62](#t62)、[66](#t66)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [77.1](issues/77-wide-layout.md#L13) 在 1920×1080、1440×900、1366×768、1024×768、1024×440 分别组合雾蓝微渐变、雾蓝纯色和中英文，每种视口四组，共二十组。 | 实测 20/20 组。版本 272587a5b，含 69 的 afddce61e [L24](issues/77-wide-layout.md#L24) |
| [77.2](issues/77-wide-layout.md#L14) 每组从真实方案选场、看仅设计成果、定位审查问题、查看拆合影响、调整片段和具体参考、比较完整正文、保存返回并重开，覆盖一处待处理或失败。 | 每组从章节画布列表打开真实方案，选第一场，查仅设计的留白镜头，打开用户可见的设计进度，确认原独立审查的背影与正面特写冲突及依据变化提示，定位图片正文并返回。看拆镜预览中的两段与原件用途，取消后对调两镜，修改第二段动作，增减第一段正面体态参考，比较新旧全文至“最终停稳”，保存、返回、重开，核对正文和勾选 [L25](issues/77-wide-layout.md#L25) |
| [77.3](issues/77-wide-layout.md#L15) 依次检查长场选中及参与者、双向返回焦点、长对白和差异连续阅读、收窄导航后的调序、低高度下模型选择和授权确认可达。 | 每组核对长对白末尾和同名人物桌左、桌右，检查定位及返回焦点，验证比较区域无横向溢出。1024×440 四组另验模型弹窗刚出现按 Escape 时仍保留片段手改 [L26](issues/77-wide-layout.md#L26) |
| [77.4](issues/77-wide-layout.md#L16) 逐组记录版本、语言、主题、输入方式、实际步骤和截图。键盘与鼠标可操作，反馈不挤占或遮挡，后台结果不抢编辑，未进入或仅截图不计通过。 | 每组延迟一次真实任务回执，再输入人工正文并选中字符偏移 2 到 4，响应到达后检查焦点、选区、内容未变。实际操作和截图抽查未见关键按钮遭遮挡 [L27](issues/77-wide-layout.md#L27) |

<a id="t78"></a>
### 78 窄屏与断点二十组 · 前置 [36](#t36)、[58](#t58)、[62](#t62)、[66](#t66)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [78.1](issues/78-narrow-layout.md#L13) 在 390×844、375×768、767×800、768×800、683×384 分别组合雾蓝微渐变、雾蓝纯色和中英文，每种视口四组，共二十组。 | 20/20 组基础往返完成。3a9e8e776，Chrome 无头浏览器，每组独立上下文，模拟触控点按，文本用 Playwright fill 输入 [L24](issues/78-narrow-layout.md#L24) |
| [78.2](issues/78-narrow-layout.md#L14) 每组从真实方案选场、看仅设计成果、定位审查问题、查看拆合影响、调整片段和具体参考、比较完整正文、保存返回并重开，至少处理一种待办或失败状态。 | 每组从画布列表选方案与第一场，查仅设计成果，读独立审查中背影与正面特写冲突，定位图片正文并返回，查看授权范围，预览拆镜的 0–7、7–12 秒和原件用途。取消拆镜后交换镜序，改第二段动作、打开模型选择并点关闭，切换第一段正面体态参考，对照新旧全文至“最终停稳” [L25](issues/78-narrow-layout.md#L25) |
| [78.3](issues/78-narrow-layout.md#L15) 依次核对触控切换与返回、同名长文和错误原因、窄侧导航与暂存、宽侧焦点与操作范围、窄横屏滚动和关闭。关键动作不依赖悬浮。 | 390 系列点按切换、定位与返回焦点通过。375 系列可区分林渡桌左与桌右，核对长对白末尾、参考用途与异常原因 [L26](issues/78-narrow-layout.md#L26) |
| [78.4](issues/78-narrow-layout.md#L16) 记录各组版本、语言、主题、输入方式、截图及未进入项，模拟触控和真机分列。反馈不挡操作，后台结果不打断手改，不能用重复截图补足分母。 | 每组延迟一次真实任务结果，手动输入后收到回执，核对焦点、文字和选区 2 至 4 未变。实际操作与截图抽查未见反馈遮挡关键操作 [L27](issues/78-narrow-layout.md#L27) |

<a id="t79"></a>
### 79 真实上游全程与零视频请求 · 前置 [30](#t30)、[36](#t36)、[42](#t42)、[61](#t61)、[68](#t68)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [79.1](issues/79-upstream-journey.md#L13) 在专项核定后，从章节「画布」和剧本快捷入口用 S08 实际完整与受限方案各走到可重开的未交付状态，记录正式剧本、专业决定和真实限制。 | 实测通过所列范围。通过剧本快捷入口核对准备并经章节画布重开，正式剧本一场六项，工程师、林渡、眼镜、阿旧，眼镜归工程师，林渡递出阿旧接住，澄清在离开后。两套均对首项手写、直配五秒、按设计编写，逐次 PUT 与独立详情相等，退出再开正文含门侧中景、车间外微风及起止，未进入其余五项的制作规划 [L39](issues/79-upstream-journey.md#L39) |
| [79.2](issues/79-upstream-journey.md#L14) 用夜入工厂追踪三次敲击、转身、遮挡与声画时点，核对独立审查、局部修正、十二秒跟拍分段、具体参考、两种正文与分批准备的实际衔接。 | 组合样本。独立夜入工厂正式稿按公开 API 建立，原始身份准备沿用清晨样本，不抵算车间两稿或 S08 夜景重建。此处未覆盖多场分批和遮挡语义正确率，分别保留 68、42 的分项证据 [L42](issues/79-upstream-journey.md#L42) |
| [79.3](issues/79-upstream-journey.md#L15) 按样本准备、分镜、规划、编写、审查、修正和恢复分别比对业务范围、工具反馈、请求、实际外发及回执。视频生成请求为零，不制作其他媒体，手工与规则无额外智能调用。 | 已观测范围。车间两稿的分类、身份、指代各一次，剧情事实完整 2、受限 3；正式剧本任务 885c5a5a、307ad8f4 [L43](issues/79-upstream-journey.md#L43) |
| [79.4](issues/79-upstream-journey.md#L16) 独立重读核对有效成果、缺项和首次偏离，无提前建卡或写画布。上游只有受阻记录时明确未进入范围，核定替代样本不能抵算真实联验。 | 实测通过所列范围。通过剧本快捷入口核对准备并经章节画布重开，正式剧本一场六项，工程师、林渡、眼镜、阿旧，眼镜归工程师，林渡递出阿旧接住，澄清在离开后。两套均对首项手写、直配五秒、按设计编写，逐次 PUT 与独立详情相等，退出再开正文含门侧中景、车间外微风及起止，未进入其余五项的制作规划 [L39](issues/79-upstream-journey.md#L39) |

<a id="t80"></a>
### 80 下游样本与边界复验 · 前置 [64](#t64)、[69](#t69)、[79](#t79)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [80.1](issues/80-business-handoff.md#L13) 给出不依赖临时库、固定编号或私有文件的公开复建步骤，覆盖仅设计、完整规划、缺一份正文、等待素材、跨场依赖及造型受限样本。 | 六次脚本退出均为 0。夜景 c460c306，原保存修订 10，修改后 11，三份采用后 14 [L67](issues/80-business-handoff.md#L67) |
| [80.2](issues/80-business-handoff.md#L14) 交给 S09b 的样本能查稳定对应、实际采用依据、预期新旧变化与未决位置，不按镜号、名称或坐标猜测，不将准备完成记成画布交付。 | 方案侧对应与新旧状态通过。分批 58698810 修订 6，跨场 dbd4c6c8 修订 4，动态影响 d96ea02a 修订 13 [L65](issues/80-business-handoff.md#L65) |
| [80.3](issues/80-business-handoff.md#L15) 向 S10a 提供制作位置、引用、编写与更新反例，向 S10b 说明待核对的最终正文、素材、用途、顺序与实收，向 S12b 列出真实使用与释放条件。 | 接收条件已列。动态承接 dc128000 删除前保存修订 14，重新绑定后两处用途为图片安排和动态承接，删除后本方案使用为空 [L68](issues/80-business-handoff.md#L68) |
| [80.4](issues/80-business-handoff.md#L16) 分别记录独立复建、S05b 实际造型及历史缺口的可证范围。缺真实造型允许准备受限样本，不能用其代替双来源联验、媒体结果或跨模块释放。 | 范围已分列。手工受限 e97bf295 修订 2，双来源 F-02 仍待联验 [L66](issues/80-business-handoff.md#L66) |

<a id="t81"></a>
### 81 同版验收与历史结论 · 前置 [41](#t41)、[70](#t70)、[71](#t71)、[72](#t72)、[73](#t73)、[74](#t74)、[75](#t75)、[76](#t76)、[77](#t77)、[78](#t78)、[80](#t80)

| 预期 | 原实测、首败及复验入口 |
| --- | --- |
| [81.1](issues/81-acceptance.md#L13) 按同一目标版本逐票回查前 80 票，覆盖 130 条用户故事和 76 个编号场景，逐条件列预期、实际、依据、最早偏离、修复和复验，缺证与未进入单列。 | 部分通过。[逐项清单](../81-evidence.md)按本次集成树固定 80 票原记录、325 项条件（含本票五项）、168 条边、130 故事、76 场景 [L23](issues/81-acceptance.md#L23) |
| [81.2](issues/81-acceptance.md#L14) 核对十种视口双主题双语言的四十组真实操作、两种编写对照、生成与审查及修正分项结果、独立有效成果全部保留和各段视频请求为零的证据。 | 部分通过。J-01 两版各二十组，断点八组另补，未执行同版全矩阵，真机未验 [L24](issues/81-acceptance.md#L24) |
| [81.3](issues/81-acceptance.md#L15) 分别报告 V1、受控 V2、真实浏览器、隔离 MySQL、S08 实际上游与 S05b 双来源。41 缺证时保留待联验，不宣称全部通过，不用受控结果判定真实语义。 | 待联验。41 的直接前置 40 已有手工样本。核对 S05b 60、61，候选建档与跨项目副本仍缺真实选定链路，0/2，未进入双来源运行时核对 [L25](issues/81-acceptance.md#L25) |
| [81.4](issues/81-acceptance.md#L16) 保留 S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮和第 81～84 票未验证等原记录与分母。实际交付、媒体实收和历史释放移交各自阶段。 | 通过记录核对。原记录不变。S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮、第 81～84 票未验证均保留原始版本和分母 [L26](issues/81-acceptance.md#L26) |
| [81.5](issues/81-acceptance.md#L17) 只复用条件相同且未受变更影响的证据，区分通过、部分通过、失败、受阻、未执行、未进入、缺证、待联验与未验证。保留最少合成证据，不含密钥、私有链接、真实项目内容或模型内部推理。 | 通过记录核对。仅索引合成证据，未扩大原样本 [L27](issues/81-acceptance.md#L27) |

## 故事与证据范围

| 规格 | 原票 | 同版缺口 |
| --- | --- | --- |
| [1](spec.md#L25) | [01](#t01) | 仅原样本 |
| [2](spec.md#L26) | [01](#t01) | 仅原样本 |
| [3](spec.md#L27) | [01](#t01)、[71](#t71) | 仅原样本 |
| [4](spec.md#L28) | [01](#t01)、[11](#t11) | 仅原样本 |
| [5](spec.md#L29) | [11](#t11)、[15](#t15)、[79](#t79) | 仅原样本 |
| [6](spec.md#L30) | [01](#t01)、[19](#t19)、[68](#t68) | 仅原样本 |
| [7](spec.md#L31) | [01](#t01)、[18](#t18)、[19](#t19)、[71](#t71)、[72](#t72) | 仅原样本 |
| [8](spec.md#L32) | [02](#t02)、[03](#t03)、[11](#t11)、[13](#t13)、[15](#t15)、[67](#t67)、[79](#t79) | 仅原样本 |
| [9](spec.md#L33) | [01](#t01)、[29](#t29)、[66](#t66)、[77](#t77)、[78](#t78) | 仅原样本 |
| [10](spec.md#L34) | [13](#t13)、[67](#t67)、[68](#t68)、[69](#t69) | 仅原样本 |
| [11](spec.md#L38) | [17](#t17)、[19](#t19) | 仅原样本 |
| [12](spec.md#L39) | [17](#t17)、[20](#t20) | 仅原样本 |
| [13](spec.md#L40) | [18](#t18)、[20](#t20)、[73](#t73) | 仅原样本 |
| [14](spec.md#L41) | [17](#t17)、[18](#t18) | 仅原样本 |
| [15](spec.md#L42) | [19](#t19)、[73](#t73) | 仅原样本 |
| [16](spec.md#L43) | [20](#t20)、[73](#t73) | 仅原样本 |
| [17](spec.md#L44) | [18](#t18)、[20](#t20)、[73](#t73) | 仅原样本 |
| [18](spec.md#L45) | [15](#t15) | 仅原样本 |
| [19](spec.md#L46) | [16](#t16)、[28](#t28) | 仅原样本 |
| [20](spec.md#L47) | [15](#t15)、[18](#t18)、[19](#t19)、[20](#t20)、[29](#t29)、[68](#t68)、[75](#t75)、[79](#t79) | 仅原样本 |
| [21](spec.md#L51) | [11](#t11)、[14](#t14) | 仅原样本 |
| [22](spec.md#L52) | [14](#t14)、[29](#t29) | 仅原样本 |
| [23](spec.md#L53) | [09](#t09)、[14](#t14) | 仅原样本 |
| [24](spec.md#L54) | [09](#t09)、[14](#t14) | 仅原样本 |
| [25](spec.md#L55) | [09](#t09)、[14](#t14) | 仅原样本 |
| [26](spec.md#L56) | [04](#t04)、[09](#t09) | 仅原样本 |
| [27](spec.md#L57) | [06](#t06)、[07](#t07)、[08](#t08) | 仅原样本 |
| [28](spec.md#L58) | [08](#t08)、[63](#t63) | 仅原样本 |
| [29](spec.md#L59) | [04](#t04)、[08](#t08) | 仅原样本 |
| [30](spec.md#L60) | [02](#t02)、[08](#t08)、[11](#t11) | 仅原样本 |
| [31](spec.md#L64) | [02](#t02)、[05](#t05)、[11](#t11) | 仅原样本 |
| [32](spec.md#L65) | [05](#t05)、[15](#t15)、[57](#t57) | 仅原样本 |
| [33](spec.md#L66) | [05](#t05) | 仅原样本 |
| [34](spec.md#L67) | [06](#t06)、[16](#t16)、[39](#t39)、[40](#t40)、[41](#t41) | 双来源待联验 |
| [35](spec.md#L68) | [02](#t02)、[07](#t07)、[32](#t32) | 仅原样本 |
| [36](spec.md#L69) | [07](#t07) | 仅原样本 |
| [37](spec.md#L70) | [06](#t06)、[07](#t07)、[10](#t10)、[17](#t17)、[30](#t30) | 仅原样本 |
| [38](spec.md#L71) | [08](#t08)、[14](#t14)、[22](#t22)、[33](#t33) | 仅原样本 |
| [39](spec.md#L72) | [05](#t05)、[10](#t10)、[13](#t13)、[15](#t15)、[57](#t57) | 仅原样本 |
| [40](spec.md#L73) | [07](#t07)、[10](#t10)、[34](#t34) | 仅原样本 |
| [41](spec.md#L77) | [02](#t02)、[04](#t04)、[22](#t22)、[24](#t24)、[65](#t65) | 仅原样本 |
| [42](spec.md#L78) | [22](#t22) | 仅原样本 |
| [43](spec.md#L79) | [22](#t22)、[23](#t23)、[62](#t62) | 仅原样本 |
| [44](spec.md#L80) | [23](#t23)、[25](#t25)、[62](#t62) | 仅原样本 |
| [45](spec.md#L81) | [24](#t24)、[62](#t62) | 仅原样本 |
| [46](spec.md#L82) | [24](#t24)、[25](#t25)、[62](#t62) | 仅原样本 |
| [47](spec.md#L83) | [22](#t22)、[24](#t24)、[62](#t62) | 仅原样本 |
| [48](spec.md#L84) | [04](#t04)、[25](#t25)、[62](#t62)、[63](#t63)、[69](#t69)、[76](#t76)、[77](#t77)、[78](#t78) | 仅原样本 |
| [49](spec.md#L85) | [33](#t33)、[37](#t37)、[62](#t62) | 仅原样本 |
| [50](spec.md#L86) | [21](#t21)、[25](#t25) | 仅原样本 |
| [51](spec.md#L90) | [12](#t12)、[30](#t30) | 仅原样本 |
| [52](spec.md#L91) | [10](#t10)、[12](#t12)、[30](#t30) | 仅原样本 |
| [53](spec.md#L92) | [10](#t10)、[12](#t12) | 仅原样本 |
| [54](spec.md#L93) | [06](#t06)、[12](#t12)、[21](#t21)、[30](#t30)、[42](#t42) | 仅原样本 |
| [55](spec.md#L94) | [10](#t10)、[12](#t12)、[23](#t23)、[66](#t66) | 仅原样本 |
| [56](spec.md#L95) | [10](#t10)、[12](#t12)、[21](#t21)、[28](#t28)、[66](#t66) | 仅原样本 |
| [57](spec.md#L96) | [12](#t12)、[13](#t13)、[28](#t28) | 仅原样本 |
| [58](spec.md#L97) | [12](#t12)、[21](#t21)、[26](#t26) | 仅原样本 |
| [59](spec.md#L98) | [21](#t21) | 仅原样本 |
| [60](spec.md#L99) | [13](#t13)、[21](#t21)、[30](#t30)、[67](#t67)、[79](#t79) | 仅原样本 |
| [61](spec.md#L103) | [10](#t10)、[23](#t23)、[26](#t26) | 仅原样本 |
| [62](spec.md#L104) | [26](#t26) | 仅原样本 |
| [63](spec.md#L105) | [25](#t25)、[28](#t28) | 仅原样本 |
| [64](spec.md#L106) | [26](#t26) | 仅原样本 |
| [65](spec.md#L107) | [26](#t26)、[27](#t27)、[30](#t30) | 仅原样本 |
| [66](spec.md#L108) | [28](#t28) | 仅原样本 |
| [67](spec.md#L109) | [27](#t27)、[29](#t29)、[60](#t60)、[75](#t75) | 仅原样本 |
| [68](spec.md#L110) | [28](#t28)、[29](#t29)、[66](#t66) | 仅原样本 |
| [69](spec.md#L111) | [16](#t16)、[25](#t25)、[28](#t28)、[70](#t70)、[72](#t72) | 仅原样本 |
| [70](spec.md#L112) | [14](#t14)、[27](#t27)、[29](#t29)、[66](#t66)、[72](#t72)、[74](#t74)、[75](#t75) | 仅原样本 |
| [71](spec.md#L116) | [03](#t03) | 仅原样本 |
| [72](spec.md#L117) | [03](#t03)、[38](#t38) | 仅原样本 |
| [73](spec.md#L118) | [03](#t03)、[31](#t31)、[38](#t38)、[43](#t43) | 仅原样本 |
| [74](spec.md#L119) | [03](#t03)、[31](#t31)、[38](#t38) | 仅原样本 |
| [75](spec.md#L120) | [03](#t03)、[31](#t31)、[38](#t38) | 仅原样本 |
| [76](spec.md#L121) | [31](#t31)、[33](#t33)、[35](#t35) | 仅原样本 |
| [77](spec.md#L122) | [32](#t32)、[67](#t67) | 仅原样本 |
| [78](spec.md#L123) | [31](#t31)、[32](#t32)、[33](#t33)、[37](#t37)、[40](#t40) | 仅原样本 |
| [79](spec.md#L124) | [37](#t37)、[64](#t64) | 仅原样本 |
| [80](spec.md#L125) | [36](#t36)、[38](#t38)、[43](#t43)、[74](#t74) | 仅原样本 |
| [81](spec.md#L129) | [33](#t33)、[34](#t34)、[37](#t37) | 仅原样本 |
| [82](spec.md#L130) | [34](#t34)、[35](#t35) | 仅原样本 |
| [83](spec.md#L131) | [33](#t33)、[35](#t35) | 仅原样本 |
| [84](spec.md#L132) | [34](#t34) | 仅原样本 |
| [85](spec.md#L133) | [34](#t34)、[35](#t35)、[44](#t44) | 仅原样本 |
| [86](spec.md#L134) | [33](#t33)、[35](#t35)、[44](#t44) | 仅原样本 |
| [87](spec.md#L135) | [33](#t33)、[36](#t36)、[63](#t63)、[77](#t77)、[78](#t78) | 仅原样本 |
| [88](spec.md#L136) | [36](#t36)、[74](#t74) | 仅原样本 |
| [89](spec.md#L137) | [34](#t34)、[35](#t35) | 仅原样本 |
| [90](spec.md#L138) | [32](#t32)、[35](#t35)、[36](#t36)、[38](#t38) | 仅原样本 |
| [91](spec.md#L142) | [39](#t39)、[40](#t40)、[41](#t41)、[45](#t45) | 双来源待联验 |
| [92](spec.md#L143) | [06](#t06)、[39](#t39)、[40](#t40)、[41](#t41)、[80](#t80) | 双来源待联验 |
| [93](spec.md#L144) | [42](#t42) | 仅原样本 |
| [94](spec.md#L145) | [43](#t43)、[46](#t46)、[50](#t50) | 仅原样本 |
| [95](spec.md#L146) | [43](#t43)、[45](#t45)、[59](#t59) | 仅原样本 |
| [96](spec.md#L147) | [42](#t42)、[46](#t46)、[50](#t50) | 仅原样本 |
| [97](spec.md#L148) | [44](#t44)、[51](#t51) | 仅原样本 |
| [98](spec.md#L149) | [44](#t44)、[45](#t45)、[51](#t51) | 仅原样本 |
| [99](spec.md#L150) | [46](#t46)、[50](#t50) | 仅原样本 |
| [100](spec.md#L151) | [39](#t39)、[40](#t40)、[45](#t45)、[47](#t47)、[64](#t64)、[69](#t69)、[71](#t71)、[76](#t76)、[80](#t80) | 仅原样本 |
| [101](spec.md#L155) | [48](#t48)、[49](#t49)、[61](#t61) | 仅原样本 |
| [102](spec.md#L156) | [53](#t53)、[54](#t54)、[61](#t61) | 仅原样本 |
| [103](spec.md#L157) | [48](#t48) | 仅原样本 |
| [104](spec.md#L158) | [49](#t49)、[51](#t51)、[53](#t53) | 仅原样本 |
| [105](spec.md#L159) | [48](#t48)、[52](#t52)、[54](#t54)、[61](#t61) | 仅原样本 |
| [106](spec.md#L160) | [53](#t53)、[56](#t56)、[60](#t60) | 仅原样本 |
| [107](spec.md#L161) | [46](#t46)、[50](#t50)、[53](#t53)、[54](#t54)、[56](#t56) | 仅原样本 |
| [108](spec.md#L162) | [45](#t45)、[51](#t51)、[67](#t67) | 仅原样本 |
| [109](spec.md#L163) | [54](#t54)、[58](#t58)、[61](#t61)、[67](#t67)、[72](#t72) | 仅原样本 |
| [110](spec.md#L164) | [48](#t48)、[49](#t49)、[50](#t50)、[51](#t51)、[53](#t53)、[54](#t54)、[55](#t55)、[67](#t67) | 仅原样本 |
| [111](spec.md#L168) | [48](#t48)、[49](#t49)、[50](#t50)、[52](#t52)、[59](#t59)、[61](#t61) | 仅原样本 |
| [112](spec.md#L169) | [53](#t53)、[59](#t59)、[60](#t60)、[61](#t61)、[79](#t79) | 仅原样本 |
| [113](spec.md#L170) | [52](#t52)、[57](#t57)、[59](#t59) | 仅原样本 |
| [114](spec.md#L171) | [52](#t52)、[61](#t61) | 仅原样本 |
| [115](spec.md#L172) | [52](#t52)、[59](#t59)、[60](#t60) | 仅原样本 |
| [116](spec.md#L173) | [57](#t57)、[58](#t58)、[68](#t68) | 仅原样本 |
| [117](spec.md#L174) | [55](#t55)、[56](#t56)、[65](#t65) | 仅原样本 |
| [118](spec.md#L175) | [55](#t55)、[56](#t56)、[57](#t57)、[58](#t58)、[60](#t60)、[77](#t77)、[78](#t78) | 仅原样本 |
| [119](spec.md#L176) | [58](#t58)、[74](#t74) | 仅原样本 |
| [120](spec.md#L177) | [26](#t26)、[27](#t27)、[30](#t30)、[59](#t59)、[60](#t60)、[61](#t61)、[75](#t75)、[79](#t79)、[81](#t81) | 仅原样本 |
| [121](spec.md#L181) | [02](#t02)、[11](#t11)、[13](#t13)、[29](#t29)、[63](#t63)、[64](#t64)、[65](#t65)、[66](#t66)、[67](#t67)、[69](#t69)、[79](#t79) | 仅原样本 |
| [122](spec.md#L182) | [65](#t65)、[66](#t66)、[70](#t70)、[76](#t76) | 仅原样本 |
| [123](spec.md#L183) | [70](#t70)、[71](#t71) | 仅原样本 |
| [124](spec.md#L184) | [47](#t47)、[70](#t70)、[71](#t71)、[72](#t72)、[73](#t73)、[74](#t74)、[75](#t75)、[76](#t76) | 仅原样本 |
| [125](spec.md#L185) | [63](#t63)、[76](#t76) | 仅原样本 |
| [126](spec.md#L186) | [64](#t64)、[80](#t80) | 仅原样本 |
| [127](spec.md#L187) | [13](#t13)、[32](#t32)、[67](#t67)、[68](#t68)、[69](#t69)、[79](#t79)、[80](#t80) | 仅原样本 |
| [128](spec.md#L188) | [77](#t77)、[78](#t78)、[81](#t81) | 仅原样本 |
| [129](spec.md#L189) | [11](#t11)、[30](#t30)、[41](#t41)、[61](#t61)、[79](#t79)、[80](#t80)、[81](#t81) | 双来源待联验 |
| [130](spec.md#L190) | [41](#t41)、[68](#t68)、[80](#t80)、[81](#t81) | 双来源待联验 |

## 场景与证据范围

| 规格 | 原票 | 同版缺口 |
| --- | --- | --- |
| [A-01](spec.md#L397) | [01](#t01)、[66](#t66) | 仅原样本 |
| [A-02](spec.md#L398) | [01](#t01) | 仅原样本 |
| [A-03](spec.md#L399) | [01](#t01)、[68](#t68) | 仅原样本 |
| [A-04](spec.md#L400) | [02](#t02)、[11](#t11)、[13](#t13)、[15](#t15)、[79](#t79) | 仅原样本 |
| [A-05](spec.md#L401) | [17](#t17)、[18](#t18) | 仅原样本 |
| [A-06](spec.md#L402) | [18](#t18)、[20](#t20) | 仅原样本 |
| [A-07](spec.md#L403) | [19](#t19) | 仅原样本 |
| [A-08](spec.md#L404) | [20](#t20) | 仅原样本 |
| [B-01](spec.md#L410) | [02](#t02)、[11](#t11) | 仅原样本 |
| [B-02](spec.md#L411) | [14](#t14)、[29](#t29) | 仅原样本 |
| [B-03](spec.md#L412) | [09](#t09)、[14](#t14) | 仅原样本 |
| [B-04](spec.md#L413) | [08](#t08) | 仅原样本 |
| [B-05](spec.md#L414) | [07](#t07) | 仅原样本 |
| [B-06](spec.md#L415) | [05](#t05)、[10](#t10)、[30](#t30)、[79](#t79) | 仅原样本 |
| [B-07](spec.md#L416) | [06](#t06)、[17](#t17)、[30](#t30) | 仅原样本 |
| [B-08](spec.md#L417) | [15](#t15)、[16](#t16)、[30](#t30) | 仅原样本 |
| [C-01](spec.md#L423) | [04](#t04) | 仅原样本 |
| [C-02](spec.md#L424) | [22](#t22)、[62](#t62) | 仅原样本 |
| [C-03](spec.md#L425) | [23](#t23)、[25](#t25)、[62](#t62) | 仅原样本 |
| [C-04](spec.md#L426) | [24](#t24)、[62](#t62) | 仅原样本 |
| [C-05](spec.md#L427) | [24](#t24)、[25](#t25)、[62](#t62) | 仅原样本 |
| [C-06](spec.md#L428) | [07](#t07)、[22](#t22)、[24](#t24)、[62](#t62) | 仅原样本 |
| [C-07](spec.md#L429) | [62](#t62)、[76](#t76) | 仅原样本 |
| [C-08](spec.md#L430) | [37](#t37) | 仅原样本 |
| [D-01](spec.md#L436) | [11](#t11)、[12](#t12)、[21](#t21) | 仅原样本 |
| [D-02](spec.md#L437) | [10](#t10)、[12](#t12)、[30](#t30) | 仅原样本 |
| [D-03](spec.md#L438) | [10](#t10)、[12](#t12)、[30](#t30)、[42](#t42)、[79](#t79) | 仅原样本 |
| [D-04](spec.md#L439) | [21](#t21)、[26](#t26) | 仅原样本 |
| [D-05](spec.md#L440) | [25](#t25)、[26](#t26)、[28](#t28) | 仅原样本 |
| [D-06](spec.md#L441) | [26](#t26)、[28](#t28)、[30](#t30) | 仅原样本 |
| [D-07](spec.md#L442) | [27](#t27)、[29](#t29)、[30](#t30)、[60](#t60)、[75](#t75) | 仅原样本 |
| [D-08](spec.md#L443) | [16](#t16)、[28](#t28)、[29](#t29)、[66](#t66)、[70](#t70) | 仅原样本 |
| [E-01](spec.md#L449) | [03](#t03) | 仅原样本 |
| [E-02](spec.md#L450) | [03](#t03)、[31](#t31)、[38](#t38) | 仅原样本 |
| [E-03](spec.md#L451) | [31](#t31)、[33](#t33) | 仅原样本 |
| [E-04](spec.md#L452) | [34](#t34)、[35](#t35)、[79](#t79) | 仅原样本 |
| [E-05](spec.md#L453) | [35](#t35) | 仅原样本 |
| [E-06](spec.md#L454) | [33](#t33)、[36](#t36) | 仅原样本 |
| [E-07](spec.md#L455) | [38](#t38)、[43](#t43)、[74](#t74) | 仅原样本 |
| [E-08](spec.md#L456) | [32](#t32) | 仅原样本 |
| [F-01](spec.md#L462) | [39](#t39)、[40](#t40)、[45](#t45)、[46](#t46) | 仅原样本 |
| [F-02](spec.md#L463) | [40](#t40)、[41](#t41)、[80](#t80) | 双来源待联验 |
| [F-03](spec.md#L464) | [42](#t42) | 仅原样本 |
| [F-04](spec.md#L465) | [43](#t43) | 仅原样本 |
| [F-05](spec.md#L466) | [46](#t46)、[50](#t50)、[53](#t53) | 仅原样本 |
| [F-06](spec.md#L467) | [44](#t44)、[51](#t51) | 仅原样本 |
| [F-07](spec.md#L468) | [45](#t45)、[51](#t51) | 仅原样本 |
| [F-08](spec.md#L469) | [39](#t39)、[40](#t40)、[45](#t45)、[47](#t47) | 仅原样本 |
| [G-01](spec.md#L475) | [48](#t48)、[49](#t49)、[50](#t50)、[53](#t53)、[54](#t54)、[56](#t56)、[61](#t61)、[79](#t79) | 仅原样本 |
| [G-02](spec.md#L476) | [48](#t48)、[49](#t49)、[51](#t51)、[53](#t53)、[57](#t57)、[61](#t61) | 仅原样本 |
| [G-03](spec.md#L477) | [48](#t48)、[52](#t52)、[59](#t59)、[61](#t61) | 仅原样本 |
| [G-04](spec.md#L478) | [52](#t52)、[57](#t57) | 仅原样本 |
| [G-05](spec.md#L479) | [54](#t54)、[58](#t58)、[61](#t61) | 仅原样本 |
| [G-06](spec.md#L480) | [59](#t59)、[60](#t60)、[61](#t61) | 仅原样本 |
| [G-07](spec.md#L481) | [55](#t55)、[56](#t56)、[60](#t60)、[61](#t61) | 仅原样本 |
| [G-08](spec.md#L482) | [58](#t58)、[61](#t61)、[74](#t74) | 仅原样本 |
| [H-01](spec.md#L488) | [02](#t02)、[13](#t13)、[32](#t32)、[67](#t67)、[79](#t79) | 仅原样本 |
| [H-02](spec.md#L489) | [05](#t05)、[57](#t57) | 仅原样本 |
| [H-03](spec.md#L490) | [63](#t63)、[76](#t76) | 仅原样本 |
| [H-04](spec.md#L491) | [64](#t64)、[80](#t80) | 仅原样本 |
| [H-05](spec.md#L492) | [13](#t13)、[19](#t19)、[67](#t67)、[68](#t68)、[80](#t80) | 仅原样本 |
| [H-06](spec.md#L493) | [68](#t68)、[80](#t80) | 仅原样本 |
| [H-07](spec.md#L494) | [69](#t69)、[80](#t80) | 仅原样本 |
| [H-08](spec.md#L495) | [29](#t29)、[66](#t66) | 仅原样本 |
| [I-01](spec.md#L501) | [65](#t65) | 仅原样本 |
| [I-02](spec.md#L502) | [70](#t70) | 仅原样本 |
| [I-03](spec.md#L503) | [71](#t71) | 仅原样本 |
| [I-04](spec.md#L504) | [72](#t72) | 仅原样本 |
| [I-05](spec.md#L505) | [18](#t18)、[20](#t20)、[73](#t73) | 仅原样本 |
| [I-06](spec.md#L506) | [74](#t74) | 仅原样本 |
| [I-07](spec.md#L507) | [27](#t27)、[75](#t75) | 仅原样本 |
| [I-08](spec.md#L508) | [47](#t47)、[63](#t63)、[69](#t69)、[76](#t76) | 仅原样本 |
| [J-01](spec.md#L514) | [77](#t77)、[78](#t78)、[81](#t81) | 缺同版全矩阵 |
| [J-02](spec.md#L515) | [30](#t30)、[61](#t61)、[81](#t81) | 仅原样本 |
| [J-03](spec.md#L516) | [79](#t79)、[81](#t81) | 仅原样本 |
| [J-04](spec.md#L517) | [41](#t41)、[80](#t80)、[81](#t81) | 双来源待联验 |

## 布局实测

77 用 272587a5b 鼠标和键盘，78 用 3a9e8e776 模拟触控与文本输入。均到保存、返回、重开，逐组动作、截图和未测项见各票第 2～4 条。767 英文纯色首次恢复超时，补译后 767、768 八组另跑，不替代其余组合。

| 视口、语言、主题 | 修订 | 原记录 |
| --- | --- | --- |
| 1024-440-en-US-solid | 12 → 15 | [77](issues/77-wide-layout.md#L31) |
| 1024-440-en-US-mist | 15 → 18 | [77](issues/77-wide-layout.md#L32) |
| 1024-440-zh-CN-solid | 18 → 21 | [77](issues/77-wide-layout.md#L33) |
| 1024-440-zh-CN-mist | 21 → 24 | [77](issues/77-wide-layout.md#L34) |
| 1024-768-en-US-solid | 24 → 27 | [77](issues/77-wide-layout.md#L35) |
| 1024-768-en-US-mist | 27 → 30 | [77](issues/77-wide-layout.md#L36) |
| 1024-768-zh-CN-solid | 30 → 33 | [77](issues/77-wide-layout.md#L37) |
| 1024-768-zh-CN-mist | 33 → 36 | [77](issues/77-wide-layout.md#L38) |
| 1366-768-en-US-solid | 36 → 39 | [77](issues/77-wide-layout.md#L39) |
| 1366-768-en-US-mist | 39 → 42 | [77](issues/77-wide-layout.md#L40) |
| 1366-768-zh-CN-solid | 42 → 45 | [77](issues/77-wide-layout.md#L41) |
| 1366-768-zh-CN-mist | 45 → 48 | [77](issues/77-wide-layout.md#L42) |
| 1440-900-en-US-solid | 48 → 51 | [77](issues/77-wide-layout.md#L43) |
| 1440-900-en-US-mist | 51 → 54 | [77](issues/77-wide-layout.md#L44) |
| 1440-900-zh-CN-solid | 54 → 57 | [77](issues/77-wide-layout.md#L45) |
| 1440-900-zh-CN-mist | 57 → 60 | [77](issues/77-wide-layout.md#L46) |
| 1920-1080-en-US-solid | 60 → 63 | [77](issues/77-wide-layout.md#L47) |
| 1920-1080-en-US-mist | 63 → 66 | [77](issues/77-wide-layout.md#L48) |
| 1920-1080-zh-CN-solid | 66 → 69 | [77](issues/77-wide-layout.md#L49) |
| 1920-1080-zh-CN-mist | 69 → 72 | [77](issues/77-wide-layout.md#L50) |
| 390-844-en-US-solid | 12 → 15 | [78](issues/78-narrow-layout.md#L31) |
| 390-844-en-US-mist | 15 → 18 | [78](issues/78-narrow-layout.md#L32) |
| 390-844-zh-CN-solid | 18 → 21 | [78](issues/78-narrow-layout.md#L33) |
| 390-844-zh-CN-mist | 21 → 24 | [78](issues/78-narrow-layout.md#L34) |
| 375-768-en-US-solid | 24 → 27 | [78](issues/78-narrow-layout.md#L35) |
| 375-768-en-US-mist | 27 → 30 | [78](issues/78-narrow-layout.md#L36) |
| 375-768-zh-CN-solid | 30 → 33 | [78](issues/78-narrow-layout.md#L37) |
| 375-768-zh-CN-mist | 33 → 36 | [78](issues/78-narrow-layout.md#L38) |
| 767-800-en-US-solid | 36 → 39 | [78](issues/78-narrow-layout.md#L39) |
| 767-800-en-US-mist | 39 → 42 | [78](issues/78-narrow-layout.md#L40) |
| 767-800-zh-CN-solid | 42 → 45 | [78](issues/78-narrow-layout.md#L41) |
| 767-800-zh-CN-mist | 45 → 48 | [78](issues/78-narrow-layout.md#L42) |
| 768-800-en-US-solid | 48 → 51 | [78](issues/78-narrow-layout.md#L43) |
| 768-800-en-US-mist | 51 → 54 | [78](issues/78-narrow-layout.md#L44) |
| 768-800-zh-CN-solid | 54 → 57 | [78](issues/78-narrow-layout.md#L45) |
| 768-800-zh-CN-mist | 57 → 60 | [78](issues/78-narrow-layout.md#L46) |
| 683-384-en-US-solid | 60 → 63 | [78](issues/78-narrow-layout.md#L47) |
| 683-384-en-US-mist | 63 → 66 | [78](issues/78-narrow-layout.md#L48) |
| 683-384-zh-CN-solid | 66 → 69 | [78](issues/78-narrow-layout.md#L49) |
| 683-384-zh-CN-mist | 69 → 72 | [78](issues/78-narrow-layout.md#L50) |
