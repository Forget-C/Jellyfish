# 33: 套别与具体用图保护

**What to build:** 被借用的图或整套须先处理引用，解除一处不释放其他用途。（S05a 用户故事 37、47、50、75、76、77、78）

**Blocked by:** 11, 17

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。在来源与使用方两端核实解除和替换的后果。对照规格样本 E、I。

- [x] 让第二个角色引用工装中的一张指定图片。分别尝试移除该成员、替换其文件或删除整套，显示实际使用位置和可处理项。更改默认图不能解除原引用。
- [x] 取消或替换失败时借图位置和原件继续可用。明确替换后重读新选择，旧文件的其他使用仍受保护。解除单处使用不会把其他角色一起清空。
- [x] 在允许安全移除后核对余下成员、默认图与可用性。解除最后一个引用或删除套别后原文件不被自动永久删除，其他套别内容不变。
- [x] 区分仍依赖具体原图和只记录形成来源的情形。不能仅凭来源名称认定仍在使用，也不能按同名对象自动接续已经失效的引用。

## Comments

第 33 票在 1ff10b581 开始，快进至 8e31e4f00 后复验。沿用 11 的空套回执防重放。整套移除或移除最后一图时，解除套内参考并保留原件，撤销首图等待状态。角色清理非待生成的空记录与 32 衔接。本票未新增迁移。

- 使用 Node 24.22.1、Chrome 1440×900 中文、真实 Worker、MySQL 8.0.39、各轮独立合成媒体目录和 jellyfish_check_s05a33_ 加时间戳的新空库。端口 15133、18133、33133。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=120000，在 front 运行 node tests/lookBorrow.mysql.mjs。无模型调用。
- 首次移除已借成员返回 409 但缺少角色名与用途，补充实际借用位置后通过。整套移除首次 404，补 POST /looks/{look_id}/remove 后拒绝在用图片和陈旧确认。PUT /looks/borrowed/{image_id} 首次 405，补事务替换后错配文件 409 并保留原选择。来源成员不支持原地换文件，PATCH 405，实际处理方式是追加并明确换借。浏览器先后因缺少替换和整套操作超时，补齐后切套出现重复移除按钮，修正确认框和预览组的重复 React 键。旧工装默认选中时同名预览也被测试定位，改为仅定位套别切换按钮。
- 复验通过样本为项目 81dd8c22-016c-41e8-a349-6ab3192ecb09，林渡的工装 59a6d5cf-056c-478d-9f8e-34416016b4bc，侧面成员 b3cc098d-49fe-4b85-aae7-0af1282f73e1。改名、换主图、追加后叶青仍借原图，替换为晚宴并解除后秦风仍可借用。最后解除后移除侧面，核对余下四图、主图和默认数及原件下载。取消整套移除后四图仍在，确认移除后晚宴内容不变且原套保存的对晚宴图片的参考已解除。夜班衍生套仍可读取，文件只剩一个造型用途，下载字节一致。同名准备空套不能接续旧借图，可明确移除。
- 从本树 FastAPI TestClient 获取 /openapi.json，运行 pnpm --dir front run openapi:gen，排除无关尾空行。结构差异仅为两项操作和 LookRemoval。pnpm --dir front run typecheck 通过。Python 3.12.7，在 backend 运行 uv run --frozen pytest -q -rs --basetemp=/private/tmp/s05a33-pytest tests/test_{tenant_models_api,tenant_access,asset_access_api,image_source_assets_api,file_access_api,file_deletion_api,file_usages,asset_task_access}.py，69 通过，11 项缺隔离测试桶，1 项未设置 JELLYFISH_TEST_MYSQL_URL。uv run --frozen pylint app 仍报既有 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。uv run --frozen alembic heads 唯一头 cf3748a06216。
- 未计入删除并发、在途生成、跨租户、全布局或 41 同版验收。未永久删除文件。
- 换用本票端口与新空库复跑 node tests/lookRemoval.mysql.mjs 通过，套别 294462a5-77f0-449f-9d47-baf88a1f0e86。覆盖最后一图长期参考、取消、合成存储暂不可用、补选和恢复后移除。git diff --check 通过。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 33.1～33.4 复核，3 项已验证、1 项修复复验。
