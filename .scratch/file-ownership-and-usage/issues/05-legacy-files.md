# 05: 旧文件承接

**What to build:** 保留旧编号、原有选图和有依据的归属，继续保护含义不明的记录。（S12a 用户故事 8、32、72）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 A。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。

- [x] 用经既有入口形成的旧上传保留、资产图片和生成媒体核对项目与全局目录，原文件编号、内容及有效选图保持一致。
- [x] 解除最后一处可安全解除的业务使用后，有可靠项目归属依据的旧媒体仍可从原项目找回和选用。
- [x] 仅能证明曾经生成或使用时保留真实来源，不按名称、上传人或内容相同补造项目归属和授权。无法核清时保留保护并说明限制。
- [x] 反复查阅、重开和筛选不触发自动清理或历史填充。若承接依赖不兼容切换，单列保留价值、风险、回退及待授权事项。

## Comments

- 起点 `a3ba8bc14`，01 已具备上传与读取。按 `backend/tests/support/file_media_access.py` 装配本机 MySQL 8.0.39、MinIO、Chromium 与受控主体，使用 33205、39205、51205、41205，隔离目录 `/private/tmp/s12a-env/t05.5XXZTP`。仅用同一合成实例。先用 `git archive ab4fd668d backend` 的旧后端和 Worker，当前前端运行 `node front/tests/fileLegacy.mysql.mjs seed`，通过实际画布与回环图片提供方得到两组红蓝输出。停旧进程后启动票树后端。测试脚本依赖 S12A_API、S12A_FRONT 和 SYNTH_GRANTS，seed 将公开回执与样本保存到授权文件旁。
- 项目 `4ab0fb88`。运行 `node front/tests/fileLegacy.mysql.mjs 0`，首败为详情名称包含任务号，按不可变存储键识别旧默认名，在读取、查找与排序时使用文件编号生成显示名。双目录搜索和预览复验通过，期间将测试等待目标从弹窗标题改为可见原件编号。删除第一张来源画布后，原件 `72a918b041825555888912ddab0a4d59` 从项目消失。此时仅剩任务输出，无剩余归属证据，不从历史反推或填充项目。
- 修正后 `node front/tests/fileLegacy.mysql.mjs 1` 复验原件 `bbc36970a5f55812bb23e00c2d969908`。删除前核对同项目画布、节点、任务和输出位置，仅在删除事务中为可证实的生成原件保留独立归属，无法核实的项目画布历史登记继续保护。删除后项目仍有原件。`node front/tests/fileLegacy.mysql.mjs 1 after` 复验两目录检索、浏览器预览、下载头、建议下载名、原件字节、另一项目受限读者和新画布重选保存，重开编号相同。仅能读第二项目的主体看不到来源任务号。切回旧后端执行 `node front/tests/fileLegacy.mysql.mjs original`，两组仍为原名。无需历史迁移或不兼容切换。
- 上传保留 `a725d2d0e0654225a9e194d7f48fb250`、演员图片 `6490e79a4c754e89a5de05b36e50b6a3`、未知用途 `a0300f8b640d4cdab796575ccdfeaef3` 在双目录各出现一次，下载与原图相同，演员选图编号一致。未知用途计数为空，删除 409 后重读未变化。同名、同上传人、同字节的个人文件 `dc5310815e3f45c18f263c1732e4b383` 只在全局出现，第二项目读者取详情 404。没有主动清理。受控主体不替代真实账号，旧样本仅覆盖上述公开入口和图片，未覆盖全部年代、视频及所有来源组合。
- `pnpm --dir front run typecheck` 通过。未改对外结构。后端 `uv run --no-sync pytest -q tests/test_file*.py tests/test_studio_files_service.py tests/test_generation_canvas_lifecycle.py tests/test_generation_canvas_images.py tests/test_canvas_file_export.py` 初次 47 通过、18 跳过、2 失败。两项仍期望删除画布后直接删原件返回 200，按独立归属和现有删除保护改验只剩 generated 归属且删除 409。`uv run --no-sync pytest -q tests/test_generation_canvas_lifecycle.py -k deleted_cards` 复验 2 通过、2 跳过。未配置独立 MySQL 测试变量。全量 `uv run --no-sync pytest -q` 在上述用例调整前已启动，提交时尚未完成。`uv run --no-sync pylint app` 仍报既有 projects.py:244 E1101、chapters/tasks.py:431 R0916。
- 补记 05 票树全量结果。上述调整前启动的 `pytest.log` 最终为 2365 通过、240 跳过、32 失败、38 错误、5 警告。其中 68 项报 `PermissionError`，另两项为删除画布后预期 200 而实际 409 的旧断言。
- 同一隔离目录的分批复跑结果为 `loopback.log` 14 通过，`reload.log` 1 通过，`loopback-rest.log` 57 通过、3 跳过，`lifecycle.log` 2 通过、2 跳过、5 未选中。各批均无失败或错误，未在调整后重新完整跑一轮，跳过项不计为通过。`lint.log` 仍仅报上述 E1101 和 R0916。
