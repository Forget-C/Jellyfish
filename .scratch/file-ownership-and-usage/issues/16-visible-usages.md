# 16: 用途合并与受限显示

**What to build:** 同一原件跨用途计数，只列获准位置，无法核清时不标为未使用。（S12a 用户故事 26、28、32、49、50、51）

**Blocked by:** 11, 12, 13, 14

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 B、D、I。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [ ] 在同一原件上汇合资产、固定记录、画布和任务用途，按可区分的位置及用途去重。归属数、历史行数均不充当使用处数。
- [x] 完整可见时逐一对照明细和数量，解除一处后只减少相应依赖，其他位置及获准历史仍可查。
- [x] 受限主体只能看到获准位置和可见计数，隐藏的名称、编号、人员、总数和用途分类不会通过详情、定位或报错返回。
- [ ] 依赖读取失败或访问范围不足时，给出不泄漏隐藏信息的必要限制，不能由零个可见位置断言全局未使用。核清后恢复真实结论。

## Comments

- 从 `e6f42c0bf` 起步，确认祖先 `303f00319`。按规格两个已确认边界执行。隔离目录 `/private/tmp/s12a-env/t16.mTTK4Y`，MySQL 8.0.39 和 MinIO 容器 `a925e1e75679`、`c65b8fa818dd`。核实回环端口 33216、39216，无外部数据挂载，空库、无桶，按正式迁移建桶。可信主体 51216、Vite 41216 与 Worker 使用相同隔离环境。以下浏览器命令按 stage.sh 的 S12A_API、S12A_FRONT 和 SYNTH_GRANTS 运行。
- `node front/tests/fileAssetLocations.mysql.mjs` 样本 `838f3275` 实际八处而 usage_count 为空。合并位置时移出路由，解决循环导入和遗漏的 task_file_state 导入。受限样本 `c3efba84` 缺 visible_usage_count，`8fd1c8b9` 无受限汇总提示。期间两轮共用授权文件导致一次布局等待超时，改为串行。复验 `b5ebc1ec` 两项目同一原件八处，解除一个成员后七处，乙项目增加演员后管理员八处，甲项目读者详情逐字段不变，可见七处。撤权、异租户均 404。真实 Chromium 两个入口各十视口、双语、两主题共各 40 组通过，含改名后定位和重开。
- `node front/tests/fileCanvas.mysql.mjs` 首败 `006f7ed3` 另存内容卡被未识别的画布登记挡住，`3f8a4eb2` 缺三处汇总提示。公开接口复查同项目只读者时，任务明细无输入但原始 canvas_run 仍带运行节点编号，改为从授权后的位置返回业务用途。实际 Worker 与本地图片提供方复验 `b72ac09a`，原件 `21ddf2c71d485d9daf6aaf19332a654f` 经再生成变成仅历史，后来两张内容卡、采用输入和运行任务共四处，任务结束后三处，取消采用后剩两张卡，再挂演员后重开三处。另一个项目读者始终零个可见位置、全局未知，详情完全相同。同项目只读者看不到私人输入及节点登记，撤权后 404，待交接输出删除仍为 409。
- `node front/tests/fileFixedLocations.mysql.mjs` 样本 `87b7c7ba` 两入口重开未核实的制作登记只提示保留，未增加真实位置。现有公开入口未构造真实固定记录与其他三类用途共存，未注入数据库读取故障，未验证所有未核清情形恢复。S05a character_look 只读核对仍待联验。受控主体不代表真实多账号、全域授权或 S12b 完整删除。
- 按 05 使用 `git archive ab4fd668d backend` 的旧后端与 Worker，通过 `node front/tests/fileLegacy.mysql.mjs seed` 在同一隔离环境新建 `9655f2b4`。切回当前后端运行参数 0，旧样本脚本只取全局前十条，较早上传的独立文件不在首屏，改为公开查询前 100 条。参数 1 复验通过。原件 `421bee9d69d35e979ca42f94dde7721c` 在来源画布删除后保留，可重选，旧名的任务号未泄漏，未知登记仍为 null，删除 409。
- 在 51216 获取 OpenAPI 并运行 `pnpm --dir front run openapi:gen`，排除仅生成尾空行的改动。仅 FileDetailRead 增加可见处数。前端 typecheck 通过。Pylint 初次新增 file_locations.py R0911 和 R0916，整理条件后 `uv run --no-sync pylint app` 仅余基线 projects.py:244 E1101 和 chapters/tasks.py:431 R0916。连接独立 MinIO 运行 `uv run --no-sync pytest -q tests/test_*file*.py tests/test_studio_files_service.py`，31 通过，2 项独立 MySQL 行锁测试跳过。
- 同步集成 `a9a20a3a5` 后以 `node front/tests/fileProcessing.mysql.mjs` 复验 07。首败 `66754711` 音轨位置已知但总数为空。按项目、画布、卡片和用途核实当前输出对应的 media 来源，登记不另计。复验 `17bbdef6` 音轨、动态尾帧和选帧文件均为一处，原视频只由内容卡及动态处理持有，删除画布后独立结果仍可重选。尚有来源登记却不能核清实际位置时继续保留未知。合并态 `node front/tests/fileCanvas.mysql.mjs` 样本 `2464bd2b` 与 `node front/tests/fileLegacy.mysql.mjs 1 after` 样本 `9655f2b4` 均通过。
- 扩展 `uv run --no-sync pytest -q tests/test_*file*.py tests/test_*task*.py tests/test_generation_canvas_lifecycle.py tests/test_generation_canvas_images.py` 211 通过、25 跳过。沙箱拒绝测试监听，18 失败、14 错误均为 PermissionError。允许本机测试端口后运行 `uv run --no-sync pytest -q tests/test_task_worker_access.py tests/test_task_dispatch.py tests/test_generation_canvas_processing.py`，48 通过、3 跳过。合并态 Pylint 仍仅上述两项基线。已停 Worker、前后端及本次两容器，保留隔离日志。
