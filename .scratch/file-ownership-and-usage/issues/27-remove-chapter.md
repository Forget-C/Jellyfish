# 27: 删章后复用

**What to build:** 删章后原项目仍可在另一章重新使用已保存的媒体。（S12a 用户故事 3、63）

**Blocked by:** 06

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 H。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。移除和删除只用可丢弃样本。

- [x] 在一章内通过实际任务保存媒体，核对原件和项目归属，另设同项目其他章节继续使用同一份文件的对照。
- [x] 按已有流程取消或拒绝删章时，章节、有效使用及文件均保持原状。
- [x] 获准删除来源章节后只解除对应业务位置，原项目仍能检索、下载并在另一章重选同一原件，既有独立使用有效。
- [x] 重开后旧章节入口不误指同名新章，不能为保留文件的可见性而保留虚假任务或使用。

## Comments

- 基线 `a1e2e0603`，含 `303f00319`。依赖 06 的受控生成和保存已可用，不抵算 06 的重复送达。按 ADR 0095、0097 和规格 H，仅核对正式交付的章节画布。只读核对 S06e `a7a3f1221` 的 remove_chapter，保留锁内鉴权、任务退役和历史清理。沿用已确认的 Chromium 与公开多客户端两个边界，未覆盖真实账号和全部迟到时序。
- 独立目录 `/private/tmp/s12a-env/t27.LfDtId`。MySQL 8.0.39 `a4acf26a538d`、MinIO `99906cc80a33` 回环 33227、39227，核实挂载、空库和无桶后正式迁移初始化。按 file_media_access.py 启动 51227、41227 及实际 Worker、本地图片提供方，运行 `node front/tests/fileChapterRemoval.mysql.mjs`。按现有 chapterRecreated 浏览器用例，由另一客户端走公开 DELETE，无新增删章 UI。
- 首败项目 `83a6fcf8` 删章后章节 404，来源画布 `9f34cd48fc195c8b9117f9586ba20d99` 仍 200。改为在删章事务内按本项目、本章及交付回执锁定画布，复用 CanvasStore.delete_record。项目 `d538c09e` 复验 404。后续测试误把总数未知当成已知，改验可见位置。检索曾误等 q 网络参数超时，核对浏览器按页筛选后改验先无匹配，再按名称预览。
- 项目 `f4535ab7`，生成期间删章 409，放行后任务 `1ec81691d75140989c72f02bc800d41b` 完成。读者删章 403，两处使用与两份原件逐字节不变。获准删章后仅释放来源画布 `a4a6352d`，`183e0cdb` 保留另一章 `c957691a` 使用，项目检索、下载、选入 `2f4ec6e9` 并保存重开成功。另一原件 `1d515ac6` 可下载，状态 unknown。两份原件均无可定位任务，总数未知。同号同名重建后画布列表为空，旧入口重开 404。提供方共一次请求。
- 后端 `uv run --no-sync pytest -q tests/test_chapter_history_api.py tests/test_chapter_access.py tests/test_chapter_one_shot_tasks.py tests/directing/test_access.py tests/directing/test_chapter_task_migration.py tests/test_generation_canvas_saved_media.py tests/test_canvas_assistant_deletion.py tests/test_generation_canvas_api.py` 247 通过，6 跳过，未设置独立 pytest MySQL 变量。`uv run --no-sync pylint app` 仍报未改动的 projects.py:244 E1101、chapters/tasks.py:431 R0916。`pnpm --dir front run typecheck` 通过，51227 OpenAPI 与现有文件相同。未改布局，未覆盖未交付草稿、场次或旧库清理。
- 同步含 26 的集成基线 `e181b6bc9` 后重启服务和 Worker，复跑上述浏览器用例。项目 `ae13f4cd` 的任务 `f058b51b`、原件 `d598595e`、独立使用 `911f1948` 和复选 `428503ab` 核对通过，另一原件 `f9bea2bd` 仍可下载且总数未知。`uv run --no-sync pytest -q tests/test_generation_canvas_saved_media.py tests/test_canvas_assistant_deletion.py tests/directing/test_access.py` 27 通过。已停止本票 Worker、服务和两容器。
