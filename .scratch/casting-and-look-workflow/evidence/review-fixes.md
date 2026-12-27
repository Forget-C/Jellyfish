# 双线审查修复

基点 488d48552，固定审查基线 3f8944da0。复用附件第七节已确认的公开边界。真实浏览器检查制作和重开，公开 API 与独立 MySQL 检查并发、失效、回执和删除，实际 Worker 与本地受控图片端检查提示词、模型、参考和请求次数。布局沿用 54 专项，受控图片不能判定相似度与艺术质量。只用合成资料。

## 环境与复现

独立工作树 `codex-s05a4-reviewfix`，初始 488d48552，与当时集成头一致。修复提交 ad93956a0。通过 `uv sync --frozen --offline`、`pnpm --dir front install --offline --frozen-lockfile` 安装本树依赖。临时容器 jf-review571 使用 MySQL 8.0.39、tmpfs、回环端口 25711。执行 `bash /private/tmp/rev571/run <用例名>`，仅替换 front/tests 对应 .mysql.mjs 的端口和临时目录前缀。每轮使用新建 jellyfish_check_review571_* 库、本树 Python、独立真实浏览器和临时文件目录，前后端端口为 25712～25717。测试结束释放本轮库。

下表日志相对 `/private/tmp/rev571/`，浏览器验收均经公开入口。red 开头是修复前的失败记录，green 开头是对应修复后的首轮复验，脚本同名日志为追加实证或回归。历史验收结论保持原样。

## 规范线

| 项 | 判断、处理及核对 |
| --- | --- |
| 1 | 确认。修订资产图片管理的单图、批量和衍生说明。未知角度不自动成为视角默认。普通衍生须选图，新人重制不复制旧图并核对新人档案照。lookChoices、lookRemake、crossDeriveLook 通过。 |
| 2 | 确认。资产图片管理和管理页面规范区分常规生成与定妆照，说明未存角色文字主动带入、本次会话清空和本机主动恢复的范围。对照 ResourceEditorDrawer、useLookSettings 的保存与恢复条件，未修改历史草稿或恢复协议。 |
| 3 | 确认。与规格线 8 同一缺陷，上传与另行采用均不能跳过新人制作。 |
| 4 | 确认。lookActorPhotos.mjs 抽取相同的合成图片、原件记录和档案照上传流程。borrowLibraryPhoto、newLookActor、lookAge、lookRegenerate、supplementLook 仍在各自独立库中断言实收，五项均通过。 |

## 规格线

| 项 | 修复及红绿证据 |
| --- | --- |
| 1 | red1 两个角色并发使用同一提交号，两次 200。改用人物回执的租户唯一键，绑定发起人、项目、角色、套和内容。查历史任务也核对归属，保留原 GenerateLook 字段顺序以兼容原摘要。green1、lookFirstRace 的公开请求为 409 与 200，胜者重放取回 c40b4e6768644da699bd65dca77baad2，异目标串行提交仍为 409，提供方累计从 3 次增至 4 次。 |
| 2 | red2 空对象返回 200。选图强制提交原视角、原选择，旧请求体须升级，显式 null 仅表示无原选择。green2、lookFirstRace、lookChoices、lookRemoval 核实空体 422、竞争 409、移除后 404 及正常改选。普通场景从公开读取结果组装原值，竞争场景仍显式复用旧值。 |
| 3 | red3a 单人补图缺少人选仍入队，red3b 改人选后旧预览仍入队。已有成员补图须明确提交人选或 null。前端预览与提交取同一份人选、试做与有序来源，后端摘要覆盖这些内容。green3、supplementLook、lookAge、mixedSupplement 验证缺失 422、旧预览 409、明确留空与真实交付。 |
| 4 | red4 同套再开仍显示“保留银扣”。仅在全部受理后结束当前制作，使下次进入重新读取该套参考及人选。green4 和 supplementLook 同套再开文字已清空，江涛档案照重新推荐，重开及另建新套通过。 |
| 5 | red5b 在第二个浏览器重试后模型和文字与原实收不同。改为沿用私有任务原参数预览和确认，服务端重核失败状态、同角度后续任务、可恢复结果及来源。green5、lookPartial 的雨夜套 71fd39fd-496e-4b81-873f-672230893d88 逆序交付后只重试失败正面，受控端第 4 次与第 1 次实收完全一致，模型 gpt-image-1-mini，附加要求“保留银扣”。另测外发未知和仅待交付不能重试。mixedSupplement 新会话补做 06568681e4144326b8d94a91b28065db、lookRemake 原套试做补做 25b6270c645d47e6a383fa5928a1c61f，失败与补做实收逐项相同，重放未再次生成。appearanceSharedLook 局改只用非主图，失败后校正视角再提交旧确认返回 422，无新增实收。 |
| 6 | red6 仍在补图的非末成员被成功移除。锁内核对正在使用的局改和补图成员后返回 409。red6b 补记原图演员后仍 published。恢复任务快照时仅为定妆照还原有序来源，受理、交付和补交共用成员、原件、人选核对。green6、mixedSupplement 的任务 f4d1d8a896d244059750797183002d50 为 conflicted，补交 409，未新增成员或外发。 |
| 7 | red7 旧的空白确认成功删除带夹克说明的待制作套。改为与列表共用 read_look。green7、lookRemake 核对旧确认 409，原样确认成功。 |
| 8 | red8b 旧演员图片可直接上传到重制空套。界面不再提供该首图入口，上传及选文件的共用追加入口返回 409。green8、lookRemake 验证新人重制及试做，lookFirstRace 复验普通待制作套仍能上传。 |
| 9 | red9 旧用途覆盖新用途返回 200。替换借图或修改用途均要求 expected_purpose，锁内比对原用途。green9、lookBorrow 旧修改 409，读回和文件位置仍为新用途，界面替换、修改及解除通过，零模型调用。 |

## 共享影响

- 定妆照使用现有人物回执、任务、权限与图片执行。未改数据库、Worker 领取、授权或文字智能入口。迁移头仍为 c05a04070001。任务快照仅在恢复定妆照时取出补图来源，内部字段排除序列化，回执沿用单一存储。跨阶段集成需保留 generation.py 的受理快照字段和 task_snapshot.py 的恢复分支。
- 用本树后端 `uvicorn app.main:app --port 25719 --lifespan off` 读取 OpenAPI，替换默认 8000 端口的 fetch，执行 `pnpm --dir front run openapi:gen`，清除生成器额外的末尾空行。见 openapi、genlog2。选择及借图修改旧调用须补原值，旧预览需重新核对。失败补做复用已有 regeneration 路径的 retry 模式，原参数和最新资料模式仍验证通过。合并其他阶段时从合并后端统一重生成契约。

## 追加核验和复验过程

- continuous3 用完全相同的图片和视角，仅改变人选、仅改变来源成员，两次均返回 409。工装套连续两次补图，首份请求 7f5d7b3e-edbb-4f88-a790-0de396da354f 明确加入张晨长期参考、叶青披风借图和本次文字，实际三图并含领口走线。第二份 56180285-6281-4de4-a634-04497e39fc49 未勾选上述两图，仅收到江涛档案照一图，提示词无旧用途和临时角色要求。初轮高负载下导航后清理挂起，仅终止本轮独占进程。第二轮浏览器与 API 不同源，改为按实际路径匹配回执。加长导航超时后通过。
- 现行浏览器脚本汇总见 results，成功脚本去重 24 项。另含旧 lookEdit 和 lookOwnership，两者在创建已退役的角色档案照时均为 409，保留旧脚本和历史状态，复验现行 appearanceSharedLook、lookAccess、personAccess。lookPartial 首轮选择模型时下拉菜单消失，先选角度再选模型后通过。mixedSupplement 首轮导航超时，放宽导航时限后通过。red8 因上轮尚未释放端口未进入业务，实际失败见 red8b。受控端收到的原始 JSON 见脚本同名文件。后端访问日志存于 server-logs。lookChoices 首轮通过进程自己的默认 25172、25173 端口运行，确认未占用后独立启停。通过 PROFILE_LOOK_PORT 再以 25712、25713 复验通过，见 choices25712。其余脚本使用分配端口。
- 前端 `pnpm --dir front run typecheck`、`pnpm --dir front run test:unit`（149 项）通过。项目 `pnpm --dir front run lint:check` 与 [55](55.md) 同为存量 14、零新增。无基线的 `pnpm --dir front run lint` 报 4 个已有 any 错误、10 个警告，错误文件 ChapterRawTextEditorDrawer、graphLayout、ProjectVisualStyleAndStyleFields 相对 3f8944da0 无差异。受影响浏览器脚本与组件直接 ESLint 有 3 个既有 no-inner-declarations，均在 characterReplay 的 race、loseReceipt、picture，以及 20 个既有 console 警告。未改动无关函数。见 typecheck2、unit、baseline、fulllint、lint2。
- 契约完成后重启本树独立后端再次导出。cmp 与已提交 front/openapi.json 逐字节一致，SHA-256 为 `7b447d6f8cbd40bafe1eabe381cfe983ac6933ac8b833e22dcb6f8c6a413e557`。见 cmp 和 final-openapi.json。
- 后端 `uv run pylint app` 初次报告 retry 判断布尔分支过多。拆开执行状态与交付状态后 pylint2 通过，10/10。保留原字段顺序的最终代码用独立迁移库执行 spot，定妆照确认、生成预览、任务和图片服务 13 项通过。

## 复核补丁 275738fbb

- 规格 1 历史兼容。运行 `backend/.venv/bin/python /private/tmp/rev571/upgrade.py green`，先从 488d48552 导出原 backend，以其测试服务启动独立库，通过公开 API 向同项目两名角色各提交同一编号，等待两份成功结果及两次实收。停止旧进程，在原测试库及文件目录以 PORTRAIT_CUTOVER=resume 启动修复后服务。ad93956a0 先认领旧请求，仅能找回第一份，见 upgrade-red 的 200、409、409。补丁先按目标优先查旧任务，再对新提交做唯一键仲裁。upgrade-green 核实两名角色分别以 200 找回 aaa37a99df9a4038aaf6024a3b7e61e5 和 1e321b445ff14746b0e0d6dfa1cfae38，第三名角色 409，重开服务无新实收。旧库未手工写入或修改任务。新任务并发继续以 lookFirstRace 复验。
- 规格 4 取消配置。red4cancel 在同一角色同套取消后再开仍显示“取消后不再带入”。取消定妆照制作时同时解除当前配置目标，参考选择页返回仍保留在编辑中的输入。green4cancel 核对演员建议外的两图均未勾选，文字清空。再次明确使用后按请求 5790d325-4b6d-41ca-9379-81418240fddf 和 1649007c-9d65-43f2-9e82-d52e83302923 复验三图到一图的实收变化。lookRecovery 复验手动恢复、取消、保存与退出通过。
- 规格 2 补充调用方。red2derive 真实衍生后旧空体选图返回 422。deriveLook 改为从所读套别组装原值，切主图与视角默认、后续移除和重放通过，零模型调用。lookDefaults 正常改选、错目标 404 和错误选择类型 422 通过，随后在已退役的角色档案照创建处返回 409。lookOwnership、lookConcurrentDefaults、lookLate 路径依赖更早的已退役写入，保留历史用例，不将其计入本阶段通过。现行并发及迟到验证采用 lookFirstRace 和 lookRecastDelivery。
- 最终复验见 typecheck3、pylint3、baseline3、final-cmp 和 final-eslint。类型检查、Pylint、项目 lint 存量基线及独立 OpenAPI 逐字节复核均通过。组件、公共夹具与本次补充脚本的 ESLint 无错误，两个历史 console 提示保留。

## 52 集成复验补丁 dd98482df

275738fbb 在独立验收库两次发现同轮读取结果不一致。首次生成任务 ee67b7697c4847c7ada037af2ddfa32c 与局改任务 afd9d54b6085455480500a6c5614ada3 的任务状态均为 published，任务结果与任务记录文件相同，但该轮管理列表缺少对应成员。见 `/private/tmp/s05a4-final-275/logs/{B,R}-candidateLookJourney.log` 和 read-red52.json。角色详情看到终态后会停止轮询，不能靠再读一次掩盖问题。

在 MySQL READ COMMITTED 下，交付可在读取成员和读取任务之间提交。管理列表现在先持角色共享锁，与该角色的交付、追加和移除互斥。仍要求读取权限，查询任务不加写锁。普通非管理列表未改。47 的四路并发读取本身未稳定复现该窗口，read-red 也通过，真实失败依据为 52 的两轮。

修复后 read-green52 完成候选建人至局改，受控端 6 次图片实收、零文字调用。以下四项均在任务已写入的同轮管理列表中找到实际成员，另与任务输出、下载及提供方逐项核对。

| 制作 | 任务 | 原件 |
| --- | --- | --- |
| 工装首图 | 4b6dbe612d0949e4821ed105261eb14f | c3b86188fa5b5a3d83a44d74a8b33d1f |
| 补图 | 0ff5bf881fc44f2b90a25fc156c39a47 | 63ae40fbcf7654ef802d1d57e06bd2a3 |
| 新人重制 | 9346ac20f01840e6972d1e4fdc9623c5 | f0ad9294fce75e44ad72a63dc8fe77f3 |
| 局改 | 4d38f594f71f488cb8b21db4fa5daf2f | 9010eab0d31757b5803791e25c7b735f |

read-green 的并行首图、追加交付及四路同时读取通过。pylint4 通过，readlint 的 47、52 脚本 ESLint 通过，dd-cmp 再次从修复后端独立导出，OpenAPI 字节一致。

增量审查后在 47 和 52 同时保留任务执行 succeeded、目标交付 published 和实际成员核对。status47 和 status52 均通过，52 的四项任务分别为 736d16c0997f4a8d89e40178891e0c19、ebaec8fb58df4c0c9e0c222d8073125e、567b4fa9290e494fbd36661975ead1d0、5b11a957e1e94daf91e4dcdfae6086ab。再跑 lookPartial、lookRedelivery、mixedSupplement 通过。

## 后端全量分组复验

主组在 ad93956a0 启动，后续补丁按上文增量复验。日志目录为 /private/tmp/rev571。各组采用独立迁移的 MySQL 库，发布器另用本机 25718 提供合成 PNG。

| 日志 | 首轮 | 隔离复验 |
|---|---|---|
| pytestfull | 3012 通过、42 跳过、1 失败、15 错误 | 画布重启用例观察到两次 POST，pytestcanvas 11 通过。15 个夹具均在插入 default-openai-openai 时触发 providers.uq_provider_config_name 唯一键冲突，pytestassistant 48、pytestrecovery 17、pytestrecheck 36 通过 |
| pytesttail | Worker 访问与任务分派同库 36 通过、3 失败 | 身份修正轮次断言在分派组独立迁移后恢复，pytestdispatch 21 通过 |
| publish | 4 通过 | 本机图片读取成功 |

按用例去重共 3113 项，分组复验后 3071 通过、42 跳过。保留同库失败记录，未改无关夹具。已移除本轮 jf-review571 容器及其临时库、旧版后端副本、升级测试合成文件和浏览器运行临时目录。
