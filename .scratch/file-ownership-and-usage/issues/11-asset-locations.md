# 11: 资产与封面定位

**What to build:** 从用途打开封面、资产图或长期参考，重复登记只计一次。（S12a 用户故事 28、29、41、46）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 D。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。

- [x] 从项目和资产的已有入口核对封面、角色档案照、演员、场所、服装、道具图片及已保存长期参考，详情中能分辨具体用途。
- [x] 同一位置既有目录关联又有业务记录时只计一次，不同图片成员或独立用途分别可查。只改主图不自动解除保存过的具体选图。
- [x] 从有权查看的使用位置打开相应资产或管理入口。能确定成员时定位该图，仅能到达父级时说明层级。
- [x] 更名后仍指向原对象，删除一处使用不影响其他位置。专用封面仍按项目设置管理，不因此混入普通素材。

## Comments

### 11 独立验收

- 从 `ab4fd668d` 起步，确认含 `303f00319`，快进到 `6a2d8b119` 后复用 06 双入口详情。按 `backend/tests/support/file_media_access.py` 在本地回环 51211、41211 运行受控身份应用和 Chromium，独立 MySQL 8.0.39 及 MinIO 经空库、空桶、挂载、端口与配置检查后正式迁移及初始化。仅经公开接口建立合成样本。执行 `node front/tests/fileAssetLocations.mysql.mjs`，环境变量为 S12A_API、S12A_FRONT、SYNTH_GRANTS。
- 首败。样本 `203b4f1a` 详情缺少成员位置。加入真实成员查询后，`bc8f7bee` 更换主图漏报两个已保存的参考用途，复用删除保护的逐条匹配条件补齐。浏览器 `658aaeb4` 无位置链接，补齐后 `fa671076` 在紧凑布局仍停留在设定页。改为用对象、成员、文件三者定位并默认打开图片页。长期参考链接标注仅打开资产详情。一次重启期间抢先访问遇到连接拒绝，等服务就绪重跑通过。
- 双入口及受限布局样本 `1042fc0c`，文件 `2a673d905ad943a7939f88c1c44f9492`。普通上传加入第二项目后，同一项目两张演员图片、四类其他图片及两个独立用途共八处，改名和切换主图后具体参考保留。删除一个成员后七处。第二项目新增使用后管理员八处，第一项目只读者整份详情保持不变，撤权和异租户均返回 404。两目录预览各跑十视口、两主题、中英文，键盘或模拟触摸打开，核对七处可见数、改名后链接可达、弹窗无横向溢出及 Escape 关闭。真实打开演员图并刷新仍选中原成员。项目概览打开设置，封面预览使用独立副本，下载字节一致，普通文件详情对该副本返回 404。
- 增补断言复验 `c1775139`、`15aec31cd3d44d55aa13a98959b022fa`。复用已通过的布局矩阵，单独运行脚本其余部分。引用中的演员成员删除返回 409，长期参考打开对应角色详情。在另一客户端移除场所图片并加入同内容的新原件，旧链接显示未找到指定图片，未选中替代图。
- 从 51211 获取契约并执行 `pnpm --dir front run openapi:gen`，仅 FileDetailRead 和 FileAssetLocation 变化，去掉生成器附加的文件末空行。`pnpm --dir front run typecheck` 通过。backend 下 `uv run --no-sync pytest -q tests/test_file*.py tests/test_studio_files_service.py tests/test_project_cover_api.py` 19 通过、11 跳过，`uv run --no-sync pytest -q -rs tests/test_image_source_assets_api.py tests/test_project_resource_ownership_api.py tests/test_asset_access_api.py` 49 通过、1 跳过。未配置 pytest 专用隔离库和桶，跳过不抵算。`uv run --no-sync pylint app` 报既有 projects.py:244 E1101 和 chapters/tasks.py:431 R0916。
- 范围。只读核对 S05a 的 CharacterLook.references 和 CharacterLookImage.file_id，当前分支没有对应模型，未合入或推断其用途，保留原有未知用途限制。仅核对资产可见使用处数，全域合并交 16。公开入口创建的是专用封面，未制造旧版普通文件直接作为封面的数据。未做真实多账号、真机、完整布局联验或跨模块删除验收。
