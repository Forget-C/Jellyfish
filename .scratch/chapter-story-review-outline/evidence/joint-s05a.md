# S05a 与 S06e 联合审查和回归

用户固定起点 `9281b7214`。先合并 S05a `c645b609c` 得到 `005e06105`，再合并 S06e `a7a3f1221` 得到 `4b58984ac`。冲突在 `front/openapi.json` 和 `front/src/locales/en-US/ui.json`。保留两侧接口、类型和译文及各自已移除的内容，“批量核对”只保留一条英文。联合后重新生成并核实接口。未合并 S12a。

下列行号均指 `4b58984ac`。规范与需求分别统计，同一行为可能在两边都有记录。修复见 `99863c62c`、`7463b73ff`，测试装配见 `5b51bad6d`。保留 [S05a 原验收](../../production-characters-and-looks/evidence/README.md)、[S06e 原验收](final.md)和未通过状态。另见[角色转演员评估及 S06e 逐项处置](joint-followup.md)。

## Standards

规范引用基于 [开发标准](../../../docs/development/standards/)及[架构文档](../../../docs/development/architecture/)。后端服务路径相对 `backend/app/services`，前端页面相对 `front/src/pages/aiStudio`。

| 级别和位置 | 规范与发现 | 修复和证据 |
| --- | --- | --- |
| 高，studio/look_generation.py 65–71，CharacterLooks.tsx 424–432 | task-execution.md 5、102 要求区分任务执行与业务交付。成功但未写入被改报为失败，lookLate.mysql.mjs 69、83 也固化了错误期待 | 保留任务状态并返回 delivery_status，只有已发布的文件可用。页面说明成功未写入，失败才显示失败重试。lookLate 通过 |
| 高，静态风险，studio/look_generation.py 93–113、163–168，task_service.py 928、954 | task-execution.md 27、65 和 asset-image-management.md 33。重放或删除先锁角色再锁任务，归档先锁任务再写角色，可能相互等待 | 保留角色锁及引用保护，读取回执、检查任务时去掉反向任务行锁。lookDeletionRace、lookLate 通过。未复现具体死锁或穷举全部时序 |
| 中，studio/profile_images.py 25–27，entity_crud.py 141、187–189 | asset-image-management.md 19、57 允许采用已存参考图。保存包含空字段，校验时省略空字段，同图误报 422 | 比较前统一省略空值，保留角色和图片的精确匹配。已存图通过，其他上传仍拒绝 |
| 中，schemas/studio/character_looks.py 78，ResourceEditorDrawer.tsx 760–763 | asset-image-management.md 65、85、91。右视图可建套和预览，局部修改却被四种新建视角限制 | 编辑沿用原图视角，新增仍限四种。lookEdit 补验 RIGHT 及任务回读 |
| 中，useCastRemoval.tsx 11–30，ProjectResourcesTab.tsx 217–243，AssetLibraryTab.tsx 230–251 | project-internal-ui.md 100、105 要求就地恢复。读取失败或范围变化后无法在原确认窗重查 | 增加重新核对操作，重新读取期间禁止删除，新范围由用户再次确认。actorRoleRemoval 通过 |
| 中，静态风险，ChapterRawTextEditorDrawer.tsx 1838、1908–1915、2112、2123，chapterDraft.ts 35–39 | 术语表“章节保存回执”“本机暂存”及 database-migrations.md 39。新增大纲后旧比较快照位数不一致，未续写也可能被判为续写 | 对有版本的八项和九项快照补齐比较值。独立读回八、九、十项样本均通过，原请求、编号和存储值不变。chapterLocalDrafts 通过 |
| 中，ChapterStoryFacts.tsx 274–283 | frontend-interactions.md 13–14。逐项核对进入、切换、返回未处理键盘焦点 | 切换时聚焦当前标题，退出回到原按钮。chapterPartialAdoption 增加焦点断言 |
| 低，ResourceEditorDrawer.tsx 744–751 | management-ui.md 115。每次启动调用 setShowPreview(false)，同一详情会话的展开状态丢失 | 仅切换目标时重置，保留同目标预览。审阅状态切换路径，生成场景参加回归 |

两项设计意见不计作硬性违规。

- Duplicated Code。chapters/tasks.py 271、388、302–304、420–422、344、470 重复 `inputs.outline_only = body.scope == 'outline'`、类型与标题。提取 AnalysisScope、_select_scope 和 ANALYSIS_TITLES，正式章节和草稿仍各自核权。
- Primitive Obsession。core/contracts/generation.py 57 的 `look_angle: str | None` 与 schemas/studio/character_looks.py 78、150 的重复正则容易不一致。生成请求改用 AssetViewAngle 和按操作校验。保留底层已有字符串及四视角新建限制，不改历史任务格式。

## Spec

[S05a 制作角色与人物资产](../../production-characters-and-looks/spec.md) 的五项发现。

| 规格原文及位置 | 发现 | 处理 |
| --- | --- | --- |
| 106、212、216 “只看到已核对的档案照和角度选择” | library_copies.py 首次创建允许省略清单，旧调用复制最新内容 | 缺省及空值 422，清单变化 409。重放先核权，返回现存副本。补验原 201 路径 |
| 241 “永久删除前展示范围并确认，执行时重新核对” | cast_removal.py 88 有实际影响仍可跳过范围核对 | 图片、默认演员或已存参考涉及删除时要求 review，缺失或过期 409。在用阻挡仍优先 |
| 236 “复制失败不得留下……不完整的共享演员” | resource_image_copies.py 29 可读的短文件被当作成功 | 校验已有长度、摘要，异常中止并回滚。新副本记实际长度和 SHA-256。原件缺摘要时不能识别所有等长损坏 |
| 104、213 “先明确选图作为档案照” | profile_images.py 25–27 无来源字段的合法上传被误拒 | 统一空值表示，公开接口正反例通过 |
| 235 “原请求已经成功时返回可重读的结果” | look_derivation.py 55–84 跨角色衍生后删掉来源，原请求重放失败 | 验证目标权限、原来源及请求指纹后找回已有副本。无回执不可新建。crossDeriveLook 通过 |

[S06e 综合核对与大纲](../spec.md) 的五项发现。第一项包含两条失效路径。

| 规格原文及位置 | 发现 | 处理 |
| --- | --- | --- |
| 239、260、371 “指出关键所指”“真正使用它的部分”“排除项零采用” | history.py 662–665、revision.py 264–286、outline.py 167–175、fact_migration.py 80–93。主动排除事实或参与者所指失效，旧事件仍可能支撑概述及检索 | 生成与重验同时检查排除范围、合读依据、参与者与未决判断。标出受影响项，不带回失效依据 |
| 264 “有效旧大纲、人工决定和可恢复进度” | review_coverage.py 58–67、131。已存人工决定送入严格的模型输出契约，导致核对拒收 | 先识别待辨或过期，再为严格校验投影已确认事件。回执保留人工记录 |
| 262、264 “无关人工文字保持原样” | analysis.py 548–577、history.py 382。同稿重做分类、指代时可能丢弃原大纲 | 带回原大纲和所用资料后重新核对。分类更新及保存重读通过 |
| 262–263 “对照发起依据、当前内容和返回结果” | ChapterRawTextEditorDrawer.tsx 1035–1053、1135–1159。手改后收到新稿，保存仍带旧依据，报 409 | 依据逐项相同才将本机措辞带入新对照，变化或迟到时保留旧结果只读。chapterOutlineDraft --regenerate 通过 |
| [34 票第一项](../issues/34-outline-arrival.md) “无修改时保持简洁的当前与新稿对照” | outline.py 266–270。旧稿没有手改时重生成可直接替换 | 首次直接成稿，此后显示更新建议，无法配对时整稿比较。核对采用前后及检索切换 |

## 集成回归

[分组和脚本记录](joint-results.tsv)按相同节点取最后一次结果，列出脚本重跑过程。后端默认全量及对应的独立补验可按节点去重，其他批次相互重叠，不累计成总分。测试使用隔离库、合成样本和本地受控提供方。没有读写实际业务数据、发起真实模型或媒体调用。

| 范围 | 联合结果 | 如何理解 |
| --- | --- | --- |
| 后端默认全量 | 2,683 项，2,443 通过，240 跳过，失败与错误均为零 | 在带 Git 版本信息的隔离副本按测试文件分五组运行。首次用纯归档时版本检查缺 Git 信息，改用本地克隆复跑 |
| 默认跳过项 | 240/240 通过 | 将默认五组 JUnit 跳过节点与补验清单逐项核对，含参数的节点多重集合完全相等。按十组用独立 MySQL 8.0.39、MinIO 及迁移入口补验。合计 2,683 个不同节点均有通过结果 |
| S05a 原八个失败节点 | 定向 8/8，随上述补验再次通过 | 五项画布用例的测试会话与 HTTP 入口使用不同权限策略实例。项目关系和跨租户同号请求两个并发夹具改用与应用一致的 READ COMMITTED。退役用例用具备业务身份的会话核对结果。原断言未放宽，不能据此倒推历史每次失败原因 |
| S05a 公开路径 | 39 个脚本逐个复验通过，含 40 种布局及 6 组键盘、触控、鼠标操作 | 分批重跑，非一次全绿。旧删除调用补传核对范围，避免测试期间同步代码触发热更新，校正预览请求路径及局部修改任务等待。首次复制、重放、回滚、删除竞争和换角均有定向覆盖 |
| S06e 专项 | 21 个验证文件，101 + 59 + 76 共 236 项通过 | 使用独立验证目录执行，含受控错误路径。测试正确识别缺口也可通过，不能据此认定三次自主补查达标 |
| S06e 浏览器 | 19 个场景或参数组合通过 | 事实、概述对照及列表各 40 种布局。含手改后再生成、键盘焦点与撤权恢复。撤权用例首次恢复后用了缺少完整概述的局部更新样本，改为完整更新样本并使用新库重跑。未把原分支的 32 组全部计作联合重跑 |
| S06e 隔离 MySQL | 10 个并发、迟到、检索及预算节点和 2 个浏览器流程通过 | 逐项核对、接管、在途取消、已知与未知费用分别检查。保留原 41、42 的组合缺口 |
| 静态检查 | 后端 Pylint 通过，Alembic 唯一头 b5d0ae4c2391，OpenAPI 与应用输出一致，前端类型检查、149 项单测通过，lint 基线 14 项无新增 | 末次把章节状态从取枚举值改为直接编码字符串枚举，三个状态的 JSON 完全一致，并定向复跑章节历史与请求。分批运行，未声称所有检查在同一提交一次完成 |

原 [S05a 矩阵](../../production-characters-and-looks/evidence/matrix.tsv) 中 US80 仍待下游联验。S06e US29 自主补齐目标和 [7 票 10 项](joint-followup.md)的原验收限制仍保留。下游实际制作、跨模块文件保护和真实模型质量均未验证。

规范轴 8 项（6 项明确问题、2 项静态风险）另有 2 项设计意见，最严重为误报任务失败及潜在反向锁等待。规格轴 10 项，最严重为未核对的档案照可入库，以及失效依据仍可支撑正式概述。
