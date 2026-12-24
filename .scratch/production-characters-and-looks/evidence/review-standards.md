# S05a 开发规范审查原始记录

以下发现针对 `e43c6fb80`。后续处理见[专项修复](review-fixes.md)和[验收矩阵](matrix.tsv)。

## Standards

审查基线为 `f76254509`，截至 `e43c6fb80`，共 202 个变更文件，无未跟踪文件。以下为静态审查，未独立运行测试或构建。组件路径相对 `front/src/pages/aiStudio/assets/components/`，服务路径相对 `backend/app/services/studio/`，规范路径相对 `docs/development/`。

### 违反明文规则

1. **单图移除可以超出已确认范围。** `CharacterLooks.tsx:276–279,456–463` 按列表长度提示「仅从本套移除」或「套内参考将解除」，请求只发送三个 ID。`look_removal.py:62–64,22–25` 按锁内实时数量决定是否停用整套并清空参考。两人各自对两张图中的一张打开确认，先后提交，第二人就会在未见整套后果的情况下清空整套。违反 `standards/frontend-interactions.md:7–8` 要求展示实际影响并取得明确授权。应提交已确认的最后一张状态，锁内发现影响扩大时拒绝并要求重新确认，补两会话交错回归。
2. **任务交付在持锁事务里下载整张结果图。** `backend/app/services/generation/publishers/asset_image.py:36–38` 调用 `look_generation.py:161–170`，先锁角色与套别，再经 `character_looks.py:128–135` 逐张查参考对象存储，随后 `await db.access.storage.download_file(...)` 并解码。慢存储会同时拖住终态提交和该角色的其他写操作。违反 `architecture/task-execution.md:27,65` 的短事务及文件下载在事务外执行规则。应在归档阶段验证内容，发布事务内按文件标识与版本复核归属和状态。
3. **切换到另一套的局部修改后，普通生成可能沿用上一目标的参考与要求。** `ResourceEditorDrawer.tsx:134,742–766` 只在非编辑时更新 `normalGenerationConfig.current`。在 A 配置生成后取消，直接进入 B 的局部修改再取消，打开 B 普通生成时 `changed` 为假，读回 A 的配置。若 A 是档案照，也会把档案照的临时参考带入定妆照。违反 `architecture/asset-image-management.md:85` 的目标切换重置规则。应在切换目标后、局部修改提前返回前清空旧配置，补上述顺序的检查。
4. **同套取消后丢失本次演员。** `ResourceEditorDrawer.tsx:431,713–714,745` 每次打开都执行 `setBatchActor(retry?.generation?.actual_actor?.id ?? null)`。同一套选好演员后取消再开，其他配置还在，演员却被清空，直接提交将记录未知演员。违反 `architecture/asset-image-management.md:77,89` 和 `standards/management-ui.md:115` 的同会话取消保留配置规则。仅在目标变化或明确恢复任务时重设演员。
5. **多角度部分受理后可重复提交成功角度。** `ResourceEditorDrawer.tsx:424–451,717` 的定妆照分支在成功后删除请求编号，未像第 469 行一样登记已受理角度。部分失败时只改勾选项，用户可立即勾回成功角度，重试时产生新请求编号并再次生成。违反 `standards/management-ui.md:115`「已受理任务不重复提交」。应在当前批次登记并禁选成功项，仅重试失败项，覆盖部分成功后重新勾选的场景。
6. **项目详情规则与新增入口矛盾。** `AssetDetailPanels.tsx:81` 和 `ProfileImageDialog.tsx:49–77` 已允许直接从主体参考补入档案照。`standards/management-ui.md:115` 仍写「项目已有详情不提供直接采用参考图片入口」。`GLOSSARY.md:523` 仍把角色档案照与定妆照全部列为待实施，与 `architecture/asset-image-management.md:17–35` 不一致。按 `standards/development.md`「接口与文档同步」第 2 条，应说明角色补选例外及已落地范围，保留尚未实施的故事选角边界。

### 判断性异味

7. **可能的 Repeated Switches。** `CharacterLooks.tsx:99–100,235,317–358,376–395` 分别用 `derivation ? … : borrow ? … : preparation ? …` 判断脏状态、保存行为、底栏和正文。新增一种编辑模式需在四处同步判断。可将互斥状态收成带类型标识的编辑状态，各表单就近维护保存与变更判断。
8. **可能的 Duplicated Code。** `character_looks.py:128–136` 与 `look_uploads.py:52–57` 都执行 `get_file_info(key=item.storage_key)` 和 `if not info.size or info.size != item.size_bytes`。可复用对已锁定文件的完整性核验，保留各入口错误文案。
9. **可能的 Primitive Obsession。** `CharacterLooks.tsx:159,173` 与 `DefaultActor.tsx:73` 用 `message === '定妆照已变化，请核对后重试。'`、`apiErrorMessage(reason) === '当前选角已变化，请核对后重试。'` 等中文文案决定是否进入冲突核对。修改标点或翻译就可能跳过恢复流程。可改用稳定错误标识并单独翻译展示文案。

共 6 项明文规则问题、3 项判断性异味。最严重的是单图确认可能未经授权解除整套参考。
