# S12a、S05a、S06e 联合审查与集成复验

联合审查起点为 `ba74573e4`，S12a 来源为 `3493d99a4`，合并提交为 `e52e1c442`。模型设置修复见 `932b12b78`，文件与人物资产修复见 `44e4f1dba`。合并时相对起点有 137 个提交。按 `git diff ba74573e4..e52e1c442` 审查合入，继续核对至 `44e4f1dba` 的修复。S05a、S06e 已在起点中，联合审查覆盖其交叉路径。

[原 S12a 验收](final.md)、[S05a 矩阵](../../production-characters-and-looks/evidence/matrix.tsv)、[S05a 复核](../../chapter-story-review-outline/evidence/joint-followup.md)和 [S06e 补验](../../chapter-story-review-outline/evidence/budget-followup.md)保留原判。以下为增量证据，不回填前期勾选，不启动 S05a.1。

## 合并与升级

- 合并 `resource_references.py` 时同时保留套别长期参考和项目范围核对。资产详情保留文件与图片成员的定位及失效提示。合并英文文案，按集成后的应用生成 OpenAPI 与客户端。
- 两个迁移分支自 `69ad3f92bc11` 分出。在 `b5d0ae4c2391` 与 `c941bd302e32` 上增加汇合版本 [da1384e3b67c](../../../backend/alembic/versions/da1384e3b67c_merge_character_looks_file_receipts.py)。未重写父版本，未对实际库执行迁移。
- 三个独立 MySQL 库从空库、定妆照分支、文件回执分支分别升级，均为单头 `da1384e3b67c`，各 87 表，`fk_character_default_actor`、`uq_file_project_request` 均在。旧套 `lo` 仍属 `ch`、请求号 `r2`。另一库的 `default/r1/join` 仍为已变更。`test_migrated_mysql_schema_matches_application_models` 通过。

## Standards

下表行号指合并时的审查位置。前六项为规范问题，后两项为维护性建议。

| 原审查发现 | 依据 | 修复及验证 |
| --- | --- | --- |
| 1. `file_listing.py` 64–80、115–120 与 `file_locations.py` 37–66、201 只查五类资产，漏定妆成员、借图和套内长期参考。仅被套内引用的上传可能列为未使用 | `GLOSSARY.md` 397–399，`asset-image-management.md` 29、45、47 | 共用 `look_file_locations`，核实来源套、角度成员、文件及所属项目。详情、列表、移除与删除保护一起核对。借用与长期参考均可从目录定位，引用解除后旧链接提示失效 |
| 2. `file_join.py` 104–106 只忽略空 `source_ref`，`look_uploads.py` 31–32、`look_removal.py` 104–105 的上传标记即使没有其他引用仍会返回 409 | `asset-image-management.md` 31、51，`workbench-design.md` 149 | 识别定妆上传 UUID 和 `removed-look:<id>` 保留。实际成员、任务或未知登记仍保护，移除与重放后可重读 |
| 3. `fileCopies.mysql.mjs` 139–145 只提交副本名，首次角色入库返回 422 | `library_copies.py` 35–36，`asset-image-management.md` 15 | 传入预览时的 `expected_profile_images`，保留首次入库核对。返回目录用例也补上正式删除前的范围核对 |
| 4. `FilesTab.tsx` 205–208、252–262 的图片、音频和视频原件读取失败无反馈 | `media-files-ui.md` 50 | 三类预览均处理加载失败，下一次打开重置错误。实际中断图片下载后可见提示和元数据 |
| 5. `FileDeletion.tsx` 24–32、45 与 `FileRemoval.tsx` 27–32、47 丢失明确失败原因及移除成功反馈 | `generation-canvas.md` 430，`frontend-interactions.md` 13 | 显示已知拒绝原因。项目中复验 403 拒绝、网络与回执同时中断、409 仍有使用及解除后成功。全局目录复验 403、409 和重试 |
| 6. `runtime.py` 283–308、316–322 与原画布文档对历史释放的说明不一致 | `development.md` 33 | 更新[画布生命周期](../../../docs/development/architecture/generation-canvas.md)、[资产图片](../../../docs/development/architecture/asset-image-management.md)和[迁移说明](../../../docs/development/architecture/database-migrations.md) |
| 7. Duplicated Code。`file_listing.py` 64 与 `file_locations.py` 37 分别枚举同一组资产类型 | 审查建议 | 收敛为 `ASSET_IMAGE_KINDS`，同时复用套别位置查询 |
| 8. Duplicated Code。`file_listing.py` 121–123 与 `task_queries.py` 128–129 均以 `len(...) == 1` 判断唯一来源 | 审查建议 | 由 `TaskQueries.files_locations` 统一返回唯一可见来源，列表和详情使用同一结果 |

## Spec

逐项对照 [S12a 规格](../spec.md)。本轮规格审查没有单列范围扩张。

| 原审查发现 | 规格原意与位置 | 修复及验证 |
| --- | --- | --- |
| 1. `file_listing.py` 64、115–120 和 `file_locations.py` 37、199–216、294–301 漏查套内依赖。原删除保护仍在，闲置结论可能错误 | 179、196 要求未核清的文件不能混入未使用，按实际成员核对档案照、定妆角度和借图 | 独立参考从使用中到解除后未使用，借图与原成员分别计数，引用期间移除被拒 |
| 2. `look_removal.py` 95–106 与 `file_join.py` 104–108 将已移除成员的保留当成持续使用 | 217 要求可安全解除时只移除此项目归属 | 解除借用、正式移除成员后再移除目标项目，原件及其他项目不变 |
| 3. `image_sources.py` 26–32、107–108，`profile_images.py` 39–45 和 `resource_image_copies.py` 38–43 的部分副本没有独立目标归属 | 158 要求副本按自身身份、目标归属和访问依据管理 | 复制时一并建立目标项目归属。入库副本、目标项目副本和原件独立，核对选图后详情与下载 |
| 4. `studio_prompts_files_timeline.py` 62–67、`resource_image_copies.py` 29、38 复制旧默认名可能带出来源任务号 | 181 限制不可见任务信息 | 副本采用可见名称。旧默认名合成样本复制后名称为 `generated-28d1826075bf`，文件 ID 不同，字节一致 |
| 5. `saved_media.py` 45–47、79–82，`file_usage.py` 46–49、`file_positions.py` 74 和画布 `files.py` 161 未单列封面 | 180、190 要求保留各自位置及有效固定引用 | 封面独占时在用，封面与卡片共用时两处，清空后按剩余引用判断。目录按画布筛选也命中封面 |
| 6. `task_queries.py` 153–158 漏掉可见的无项目生成输出时间 | 200–202 要求同时涵盖授权项目、无项目文件与生成时间筛选 | 使用唯一可见且能核实的媒体任务。自由画布结果可查时间，受限主体仍不能推断其他项目的生成任务 |

## 集成复验

本轮仅使用合成资料和独立服务。浏览器为 Chromium，隔离 API、MySQL 与文件存储。涉及生成时使用实际 Worker 和本地受控响应。两个 MySQL 容器、两个 MinIO 容器仅绑定回环，人物专项复用独立临时媒体目录。节点计数按各自测试组给出，组间有重叠。

- **并发设置**　S12a 先前记录的配置 500 已复现。两个首次请求同时插入同租户设置，触发 MySQL 1062。已有设置直接读取。首次建立在保存点内处理目标唯一键竞争，其他异常继续抛出。SQLite 在保存点前建立事务。预热两个连接的公开接口测试先失败，修后租户设置相关 MySQL 8 项通过。未把旧 500 从记录中删除。
- **文件与画布**　对 `test_generation_canvas_lifecycle.py`、`test_file_deletion_api.py`、`test_file_access_api.py`、`test_file_usages.py` 启用本地隔离 MySQL 和存储，共 28 项通过。含真实数据库提交、独立缩略图、Range、撤权和未知大小。删除重试另有受控存储故障样本。
- **目录与项目**　`fileCopies`、`fileChapterRemoval`、`fileHiddenUsage`、`fileOwnershipRace`、`fileFreeCanvas`、`fileDeletionRace`、`fileGeneration`、`fileAssetLocations`、`fileDeletion`、`fileRemoval`、`filePicker`、`fileRanges`、`fileGlobalRemoval`、`fileReturn`、`fileMedia`、`fileReplay`、`fileSourceIsolation` 最终分别退出 0。均为 [front/tests](../../../front/tests) 下的 `.mysql.mjs` 脚本。目录定位与筛选在项目、全局两处各核对 10 个视口、两种主题、中英文共 40 种组合。移除与选择器另核 40 种。使用模拟触控，未验真机。
- **原件与授权**　样本 `12623618` 隐藏用途 0→1→3。`2a91dd08` 核对并发加入、重放和交错移除。删除交错仅 `73454e84` 与 `2c046221` 两件消失。自由画布 `e35c0fab` 失去最后依据后任务返回 `input_file_missing`，实收 0，合法重选后 1。`fileGeneration` 的加入与重试期间未增加调用。没有计数的路径保持未知。
- **S05a**　`lookBorrow`、`lookReferences`、`chooseProfile`、`lookRemoval`、`lookDeletionRace`、`publishProfile`、`publishAfterSelection`、`publishRecovery`、`crossDeriveLook`、`lookOwnership`、`lookUploads` 最终通过。入库核对对应历史 27.1、28.4、30.2、US64。文件与角色联验包括多角度、长期参考、借图和独立副本。`lookReferences` 在查询、加入、重放与移除后文本和媒体实收均为零。刻意使媒体目录不可写及模拟复制失败的用例保留失败响应。已退役任务仍引用的原件不作为可删除正例。
- **S06e**　`chapterOutline.browser.mjs` 有意留白、关键缺失、次要问题和中断四组通过。另对每个测试节点新建独立 MySQL 库，运行 `tests/agent_validation` 下 `test_mysql_edits.py` 的并发决定和取消、交付、修改后三种迟到结果，`test_mysql_outline_search.py` 保存期间查询，`test_mysql_review_budget.py` 的 1、2、3 和两种重启情形，共 10 项通过。隔离副本未带 Git 元数据，专项子进程的版本号为空，按副本及运行指纹核对，10 组均为 `14502fad6e91cdea455a7bdfa9fd9d5cbb2ad8892a829ac4c8a138438351ce79`。专项运行期间主树只调整了已有设置命中时读取数据库方言的时机，设置接口另行复验。
- **全量与复跑**　后端默认 `pytest -q` 首轮收集 2,684 项，2,441 通过、240 跳过、3 失败。隔离副本缺少 Git 版本号引起开发 Worker 身份断言失败，提供只读 Git 修订信息后修复验证环境。另两项图像、视频模型选项测试暴露已有设置也被要求查询数据库方言的问题，延后该检查。重跑 `test_dev.py`、`test_llm_api_responses.py`、`test_tenant_models_api.py`、`test_tenant_settings.py` 共 53 通过、1 跳过，覆盖原 3 个失败用例。另跑 MySQL 组 8 通过。未再跑完整第二轮，原跳过项未算通过。
- **静态检查**　`pylint app` 10/10，最后调整的设置模块单独复验 10/10。前端单测 149 通过，`typecheck` 通过，`lint:check` 存量 14、无新增。应用 OpenAPI 与仓库文件逐字节一致。`git diff --check` 通过。

已按本轮标签与容器 ID 核实并停止 4 个自动移除的测试容器，清理 32 个授权夹具目录、4 个 pytest 目录及本轮隔离副本。未操作既有工作树、实际项目资料或真实模型。

## 补证与交接

| 历史条目 | 本轮补证 | 仍保留的边界 |
| --- | --- | --- |
| S12a 01.4、03.3、19.3、20.2、35.3 | 仅在一次性合成库将公开上传的 `f4842837` 大小置空并配独立缩略图，另上传真实零字节 `1de0e36b`。两个目录显示未知与 0 B，最大 0 仅命中后者。未知大小不命中最小 0 或未使用大文件条件。缩略图与原件字节不同，目录只有一件。Range 返回 206，撤权后原件与缩略图均 404。中断图片下载仍可见文件信息 | 人工制备的存量样本仅证明读取、筛选与授权。没有验证现行生产端自动产出缩略图或外部签名地址存续 |
| S12a 09.2、15.3–15.4、16.4 | `5967e04f` 三种媒体混查时，图片选择保留普通图、专属图和合法独立副本。音频与视频入口分别只列匹配素材，取消不加入。自由画布撤权、目录离线重试和来源返回通过 | 未在同一真实浏览器流程接通 MCP，未注入每一类内部依赖读取故障 |
| S05a US80、S12a 41.5 | `1d8f7e38` 将同字节图片上传为独立定妆成员。删除来源章及画布、重建后成员、位置和字节仍一致，受控提供方保持一次。项目删除先被 409 阻止，确认解除套别后再按原业务路径处理 | 独立上传不证明来源场次、创建草稿和共享同一原件的全部组合。跨模块删除与释放仍交 S12b |
| S12a 其余缺证 | 原有 71/80 个故事、146/165 项限定通过的口径保留。此次不重算历史总数 | 固定记录、制作备注与验收材料缺公开正例，远端迟到回调、临时缓存与重复投递全组合、真实账号、实签及所有管理路径零调用仍无完整证据 |
| S06e 28.3、37.2、51.3 | 维持 177/180 和 48/51 张完整验收的原结论 | 正式剧本重读两项交 S07，整章独立标注分母交 S06f。三请求失败、八请求受控结果及真实语义限制分别保留。未调用真实模型 |

本轮共发现 Standards 8 项（6 项规范问题、2 项建议），其中最严重的是套内使用遗漏。Spec 6 项，其中最严重的是实际使用中的原件可能被判为未使用。以上发现均已处理，未将限定补证扩为全域通过。
