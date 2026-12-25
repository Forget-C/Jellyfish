# 12: 固定记录与留用成果

**What to build:** 列出仍依赖原件的固定记录和保留成果，保护实际使用。（S12a 用户故事 28、30、40）

**Blocked by:** 01

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 D、J。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。

- [ ] 用已有固定记录和明确留用的成果核对实际文件，能看出哪个章节、场次或记录仍依赖原件。
- [ ] 来源被替换或不再是最新结果时，仍被固定记录使用的原件继续受保护，不按当前预览推断。
- [ ] 区分只作追溯的记录和需要原件的保留项。现有制作备注、验收材料与历史限制不因显示分类变化而解除。
- [x] 同一文件有两处保留时，仅解除已获准处理的一处，另一处仍可读且继续阻止误删。

## Comments

### 12 独立验收

- 起点 `c13a0ca93` 含 `303f00319`，沿用 01 保护和 11 的可见位置模型。通过 stage.sh 分步检查回环 33212、39212、空 MySQL 8.0.39、无桶 MinIO 与配置后迁移初始化。第一次检查数据库尚未就绪，重查通过。受控身份应用与 Vite 分别在 51212 和 41212。环境目录 `/private/tmp/s12a-env/t12.CTVnmP`。
- 运行 `node front/tests/fileFixedLocations.mysql.mjs`，按隔离环境传 S12A_API、S12A_FRONT、SYNTH_GRANTS。首败 `faf90e36` 无固定记录字段，加入真实 Take、剪辑帧和经正文或冻结依据核实的制作位置。仅有来源登记不算真实使用，单列保护提示。接口 `d79b6a77` 通过。浏览器 `7b52c3d6` 无提示，补双入口显示后通过。普通上传 `3155f7f9` 解除返回 404，核对现有入口只支持 generation_upload，调整合成样本。
- 合成样本 `c39686bf`、原件 `8bde84d8f8534919a6361b5ef93e2ede` 经公开接口在两项目登记画布上传保留，乙有不能核实的 Take 登记。甲只读成员的详情不变，授权乙后 Chromium 在全局与项目文件、1440 和 390 宽度重开均有保留提示且无横向溢出。管理员解除甲成功，解除乙及删除原件均 409，另一端仅见乙归属且下载字节不变。撤权和异租户均 404。
- 由 51212 公开 OpenAPI 生成客户端，清理生成器末尾空行。前端 typecheck 通过。backend 运行 `uv run --no-sync pytest -q tests/test_file*.py tests/test_studio_files_service.py tests/directing/test_{continuity,production,feedback,retired_routes}.py` 110 通过、11 跳过，未另配 pytest 专用库桶。运行 `uv run --no-sync pylint app` 仍有既有 projects.py:244 E1101 和 chapters/tasks.py:431 R0916。
- ADR 0025 退役旧写入接口，隔离空库无法经已确认入口新增真实固定修订、Take 或剪辑帧。未绕过业务入口造数，未以登记替代真实固定记录。正例、来源替换、历史追溯与备注、验收材料的完整联验仍缺证，未改动删除规则。仅定位到记录编号和所属章节或项目，未恢复已退役页面。受控主体与局部布局不抵算真实账号或全域验收。
- 与 14 集成复验。以 `a132c9545` 合入 `9ff4574c9`，保留画布和固定记录两类位置，从 51298 隔离后端重新获取 OpenAPI、生成客户端。对比双方路径未变，详情原有字段定义均保留。前端 typecheck 通过。环境 `/private/tmp/s12a-env/t98.zV5OFd`，Chromium 41298、MySQL 33298、MinIO 39298。依次执行 `node front/tests/fileFixedLocations.mysql.mjs` 和 `node front/tests/fileCanvas.mysql.mjs`，均通过。样本 `bab42217` 两入口显示未核实提示，解除甲成功，解除乙及删除均 409，下载一致，异租户和撤权均 404。样本 `0a79f2c8` 实际 Worker 与本地受控提供方验证另存、再生成、采用输入和混合用途保护。真实固定记录正例仍缺证。
- 集成态 backend 运行 `uv run --no-sync pytest -q tests/test_*file*.py tests/test_studio_files_service.py tests/directing/test_{continuity,production,feedback,retired_routes}.py`，117 通过、11 跳过。全量 Pylint 仍仅报前述两项既有问题。
