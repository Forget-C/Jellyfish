## Standards

### 已记录的规范偏差

1. **项目目录重试会跳过失败刷新，甚至没有任何反应。** `front/src/pages/aiStudio/project/ProjectWorkbench/tabs/FilesTab.tsx:62,232` 在原件失效时执行 `data.load(true, true)`，出错后却统一执行 `loadFiles()`。`front/src/pages/aiStudio/files/useManagedFiles.ts:36–38` 在旧列表已读完时直接返回，仍有下一页时则追加下一页。前者会一直锁住旧结果，后者可能清掉错误并重新启用失效行。按 `docs/development/standards/media-files-ui.md:59–60,77` 的失败恢复与重试要求，应区分追加和刷新，失败后重试相同读取范围。建议覆盖原列表已读完和未读完两种情况。
2. **取消移除后键盘焦点丢失。** `front/src/pages/aiStudio/files/components/FileRemoval.tsx:19,35,50` 在展开时卸载入口，仅全局入口有自动聚焦的选择框。项目内没有接收焦点的控件，取消时也只重置状态。按 `docs/development/standards/frontend-interactions.md:13` 的确认焦点规则，应把焦点移入确认区域并在取消后送回入口。可复用同目录 `FileDeletion.tsx` 的处理。
3. **画布选择器与设计标准不一致。** `front/src/pages/aiStudio/assets/components/FileLibraryImagePicker.tsx:55` 和 `front/src/pages/aiStudio/generationCanvas/MediaContentEditor.tsx:114,150` 删除了释放入口并加入项目选择流程，`docs/development/standards/workbench-design.md:149` 仍写着“项目文件的上传保留操作位于卡片更多菜单”。按 `docs/development/standards/development.md`“接口与文档同步”第 2 条，应更新这条规则。规格明确取消单独释放入口，保留现有交互即可。
4. **工作台共用确认绕过共享按钮。** `front/src/pages/aiStudio/files/components/PickerJoin.tsx:68` 在工作台弹窗中复用 `FileJoin.tsx:62`，其主操作固定渲染 AntD `<Button type="primary" ...>`。按 `AGENTS.md`“开发规范”及 `docs/development/standards/workbench-design.md:16–19,29`，画布侧应使用 `WorkbenchButton`。保留文件管理页的普通按钮，在共用确认组件内区分所处界面。
5. **路由决定归属业务规则和重放后的写入。** `backend/app/api/v1/routes/studio/files.py:92–100,244–249` 用 `parts[1].casefold() in {'media', 'processor', 'frame'}` 解释画布来源，并按回执决定 `changes, usage = {}, None` 后再调更新。按 `docs/development/standards/development.md`“代码规范”第 4 条，来源分类和重放写入编排应放在服务层，路由保留收参、鉴权和响应处理。

### 判断性建议

6. **Duplicated Code。** `backend/app/services/studio/file_join.py:25–27` 的 `row.usage_kind == "upload" or (row.usage_kind in {"generation_upload", "generated"} and not row.source_ref)` 与 `file_locations.py:164` 的 `admin or row.usage_kind == "upload" or (row.usage_kind in {"generated", "generation_upload"} and not row.source_ref)` 重复判断普通归属。可提取该谓词，保留各调用点的项目、管理员条件以及删除路径对来源更严格的要求。

共 5 条规范偏差、1 条判断性建议。影响最大的是项目目录刷新失败后无法可靠恢复。本次为只读审查，未运行构建或用例。

## 修复与复验

基线 `3100f5283`。本轮合成样本使用受控身份、Chromium、独立 MySQL 和 MinIO。日志在 `/private/tmp/s12a-env/t42.f6IEhk`。

1. 项目目录现在按失败类型重试，刷新从第一页重读之前的范围，追加从原游标继续。起初直接撤权还会关闭项目，改由管理员从项目移除样本，在详情真实返回 404 后将浏览器临时离线，再恢复网络。修复前 `8622f8e4` 已读完时没有请求，`c7a0a86a` 未读完时直接请求第二页。修复后 `fileRemoval.mysql.mjs` 的 `ec8bf92c` 已重读第一页，但用例停在虚拟列表底部，随后另一轮同秒上传时指定样本不在首屏。改用首屏实际样本并回顶，单独复跑该脚本两种重试路径，`00a81473` 两次首个请求均为第一页，显示新文件且失效行消失，见 `retry-green2.log`。未将先前整轮记为通过。
2. `fileRemoval.mysql.mjs` 样本 `d14d2af4` 首败于取消按钮未获焦点。现项目内聚焦取消，全局聚焦选择框，取消后均回到入口。项目 `ec8bf92c` 通过键盘取消、再次确认、重开及 40 种布局，全局 `fileGlobalRemoval.mysql.mjs` 样本 `566e5c8e` 也通过焦点和 40 种布局。
3. 工作台设计标准已改为限定项目选择并允许确认加入，去掉过时的单独释放说明。
4. 共用确认在项目选择器使用 WorkbenchButton，管理页沿用原按钮。`filePicker.mysql.mjs` 样本 `fe9c830b` 通过加入、选用及 40 种布局。
5. 系统来源分类和旧用途重放写入编排移入服务层，路由保留鉴权和响应映射。`fileReplay.mysql.mjs` 样本 `9ddabceb` 通过。
6. 共享授权和可见登记共用普通归属判断。项目、管理员条件和删除的严格来源判断分别保留。

前端快照运行 `pnpm run typecheck` 通过。后端运行 `python -m pytest -q tests/test_canvas_mcp_upload.py tests/test_file*.py tests/test_studio_files_service.py`，20 通过、11 跳过。启用本次隔离桶后单跑 `test_file_access_api.py`，9 通过，2 项 MySQL 行锁用例因测试夹具使用 SQLite 跳过。`uv run --no-sync pylint app` 退出 10，和集成基线日志相同，仅 projects.py:244、chapters/tasks.py:431 两项既有诊断。全量与同版验收由集成阶段另记。
