# 36: 归属与权限交叉核对

**What to build:** 拒绝错配的项目、套别、来源、图片、文件和角度，原有资料不变。（S05a 用户故事 26、27、32、42、47、50、75）

**Blocked by:** 12, 15, 17

**Status:** ready-for-agent

**验收边界**　经同一公开接口、隔离后端、隔离 MySQL 与文件存储补验，按各端回执和正式重读判定。对照合法与错配输入，补验交错第 1 类。对照规格样本 D、E。

- [x] 用两个项目及同名角色交叉提交角色、套别、图片成员、实际文件和视角，既测明显越界也测本项目内来源错配。拒绝写入，错误不暴露无权查看的档案信息。
- [x] 分别尝试服装与道具错类、主体来自另一对象、库中图片作为许可参考和另一项目专属图。只允许符合实际范围和用途的引用，不借合法文件标识绕过来源检查。
- [x] 混入非图片、正在删除、已删除、失效成员及成员已换文件的输入，保存时重新核实。无效项不得作为可用图片或默认图，不自动选用替代文件。
- [x] 对照拒绝前后的两端角色、档案、造型、现有参考和可访问文件。独立项目、已保存的有效用途及原选择完整保留，无越权副本。

## Comments

第 36 票从 b405cbf05 开始，在 b4970328d 完成四项专项复验，随后快进至 35c1dc7ce（仅 40 票界面和测试变化）。本票只补测试及隔离存储适配，未改生产接口。第 41 票同版、全量、布局验收另计。

- Node 24.22.1、Chrome、Python 3.12.7、真实 Worker、受控提供方、独立媒体目录及 MySQL 8.0.39。端口 15336、18336、33136，每轮新建 jellyfish_check_s05a36_ 加时间戳空库。按 03 设置 CANVAS_TEST_PYTHON 和 CANVAS_BROWSER_DATABASE_URL，启动窗口 90 秒。在 front 运行 `node tests/lookOwnership.mysql.mjs`。首次登记删除后引用返回 410，但测试服务未执行清理，合成文件仍在。增加本地媒体目录内删除适配并调用真实 FileCleaner，复验清理前后目录内字节从有到无，两次混入参考均为 410。无权项目读取首次预期 404，按项目授权规则修正为 403 后重跑通过。
- 同名林渡分属 4eca4c05-45b6-45a1-9782-93b7ea499091、573e70d0-1361-4563-95ae-72889b4db4b0。普通成员可为工装 1ecc2390-8db9-4fcc-bab6-862ac530ce58 保存库演员、项目大衣和眼镜。另借叶青长衫 0ce4727db9ff41c593714d8993a53e2b。错主体、服装与道具错类、错成员、角度、文件、移除及换图旧成员为 400，音频 422，另一项目裸文件 403。跨套设默认与错角色编辑 404，借图错配 409，跨项目借图 400。拿另一角色 expected_profile_images 入库为 409。
- 撤去另一项目访问后读取和借图 403，引用及下载该项目演员图 404。切至异租户管理员后保存和下载原租户库图均为 404。拒绝回执未带受限名称。重读三角色、档案、造型、借图、演员清单、媒体目录及 12 份原图下载内容一致，模型零调用。
- `pnpm --dir front run typecheck` 同步 40 前后通过。首次 pytest 路径误写，未运行。改为 backend 下 `uv run --no-sync pytest -q --basetemp=/private/tmp/s05a36/pytest tests/services/test_file_cleanup.py tests/test_{file_deletion_api,asset_access_api,image_source_assets_api}.py`，60 通过，1 项 MySQL 并发跳过。新库 `python -m tests.isolated_mysql migrate` 升级到唯一头 cf3748a06216，再经 tests.isolated_mysql pytest 执行 test_mysql_concurrent_same_upload_request_returns_one_object 与 test_migrated_mysql_schema_matches_application_models，两项通过，Alembic path_separator 弃用警告一条。专属容器已移除。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 36.1～36.4 复核，4 项已验证。
