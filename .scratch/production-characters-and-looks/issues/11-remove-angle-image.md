# 11: 移除图片与补选

**What to build:** 同组补选，缺角度不借图，保护最后一张在用图片和原文件。（S05a 用户故事 32、35、37、75、76、78）

**Blocked by:** 10

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。分别核对图片成员和原文件的实际可用性。对照规格样本 C、I。

- [x] 分别移除允许移除的主图、角度默认图、普通备选和同时具有两种标记的图片。按已有稳定顺序在本组补主图，在原角度补默认，不改变无关选择。
- [x] 移除某角度最后一张图时该角度不再有默认，不从别的方向或档案借图。若整套已无有效图，不能继续标成可用造型。
- [x] 移除最后一张在用图前核对具体引用。仍在使用时阻止破坏性操作，取消或失败保留成员、原默认及文件，无法查清使用时不放行。
- [x] 对照移除一个允许移除的相册成员与永久删除原件。移除后原文件仍能通过有权访问的入口查到，其他使用不受影响。

## Comments

基于 af43f24b7 的第 11 票局部复验。未替代 17、33、34、37 的跨角色借用、并发与在途任务验证，以及第 41 票同版验收。

- Node 24.22.1、Chrome 1440×900、真实 Worker、独立合成媒体目录、MySQL 8.0.39，使用 15111、18111、33111 及每轮新建的 jellyfish_check_s05a11_ 前缀空库。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 后在 front 执行 `node tests/lookRemoval.mysql.mjs`。首次并发建表启动超时，改用 CANVAS_BROWSER_MYSQL_STARTUP_MS=120000。有效成员首次 DELETE 返回 404。增加接口后，同套按列表成员编号升序补选、拒绝错套和旧回执重放通过。
- 最后一张图被角色用作长期参考时首次错误返回 200，补核长期参考与活动任务后返回 409。浏览器最初找不到移除按钮。补入口后键盘展开、取消、触控确认和查看使用方通过。临时移走本轮合成媒体目录时首次错误返回 200，复用选图的文件锁与存储检查后返回 409，默认和成员保留。恢复后重试成功，空套退出列表。
- 通过样本为角色 b7761187-69d3-4068-80e1-df259949adc2 的工装 6574520b-eee2-4a19-8352-f225adb9e766。分别移除普通备选、主图、正面默认、仅剩侧面和双标记最后一张，逐次读取成员及默认，晚宴保持原值，共用主图的档案成员仍在。永久删除在用原件被拒，移除后核对项目上传保留和四份实际下载字节。未删除实际文件。换用本票端口复跑 lookDefaults.mysql.mjs 通过。未触发真实模型，未验证完整布局矩阵、活动任务交错或真实永久清理。
- 本树 FastAPI TestClient 读取 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，还原无关空行，结构比较仅新增成员 DELETE 路径。`pnpm --dir front run typecheck` 通过。Python 3.12.7，在 backend 执行 `uv run pytest -q -rs tests/test_asset_access_api.py tests/test_image_source_assets_api.py tests/test_file_access_api.py tests/test_file_deletion_api.py tests/test_file_usages.py --basetemp=/private/tmp/s05a11-pytest2`，50 通过、12 跳过。11 项缺独立 S3 测试桶，1 项缺 JELLYFISH_TEST_MYSQL_URL。`uv run pylint app` 退出 10，沿用 schemas/studio/projects.py:244 E1101、services/chapters/tasks.py:431 R0916。无新增迁移，`uv run alembic heads` 唯一头 b47ee36fa114。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 11.1～11.4 复核，3 项已验证、1 项修复复验。
