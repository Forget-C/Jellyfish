# 26: 删卡及删画布后复用

**What to build:** 解除目标位置，保留其他引用及原项目重选能力。（S12a 用户故事 33、35、62）

**Blocked by:** 14

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 B、H。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。移除和删除只用可丢弃样本。

- [x] 在项目画布保存媒体，另在其他卡片或画布中使用同一原件。删除来源卡后只解除真正随之失效的位置。
- [x] 删除一张允许删除的画布后，原项目仍可找到、下载并重新选用保留文件，其他画布的使用保持不变。
- [x] 对照仍有历史与没有历史的原件，删除来源后不伪造可定位的原卡片，不把仍在用的旧结果降为仅历史。
- [x] 取消或因已有保护而删除失败时不提前解除关联，删除业务对象不触发原件永久删除。

## Comments

- 基线 `5e5498445` 已核对祖先 `303f00319`。隔离目录 `/private/tmp/s12a-env/t26.cqC6TP`。核实 MySQL 8.0.39 `68894e22e0b1` 和 MinIO `79ce169437ad` 的回环映射 33226、39226、挂载、空库和无桶后正式迁移建桶。51226、41226 运行受控主体后端与 Chromium，实际 Worker 使用本地合成媒体或本地图片提供方。服务和容器已停止。
- 由 `git archive e6f42c0bf backend` 旧后端与 Worker 生成四组样本，使用 `fileProcessing.mysql.mjs` 的建样段（现可用参数 `seed`）。切回当前版执行 `node front/tests/fileProcessing.mysql.mjs verify 项目编号 画布编号 视频编号`。首次复用旧文档时测试重复追加卡片导致 422，改为直接读取保存文档。样本 `40b0a88c` 删画布后项目文件从四份降至一份，尾帧、音轨和手选帧全部丢失项目归属。现于删除事务内按实际处理任务、选帧和文档帧补齐已证实的旧归属，保留未知登记。未从已消失的关系反推或迁移数据。
- 复验 `d0d9c42b`、`ad6b6b6c` 及当前版无参 `0c3503e8`。去掉源视频卡后独立选帧仍用，断开的音轨和动态尾帧已无当前位置。删画布后三份各保留一条 generated，下载字节一致，音轨和手选帧从项目选择并保存重读。读者可下载，撤权和异租户均 404。
- `node front/tests/fileCanvasDeletion.mysql.mjs` 首次未匹配带空格的取消按钮。样本 `6d666799` 误期望删画布后仍能查任务，核对任务读取规则后按目标消失验未知，不以此认定零处。复验 `cf60ed47` 的生成卡删除后 `b0ebd921` 仅历史，删除画布后无任务位置、总数未知、原件删除 409。另一画布 `2be3ae5d` 仍使用 `6d03cda5`。取消和旧修订 409 都保留普通上传 `63eb74ec` 的位置，确认删除后无历史、未使用，下载与原图一致，重新选用保存重开编号相同。未知用途同字节文件保留归属且删除 409。
- 快照 `pnpm --dir front.HiLjEu run typecheck` 通过。后端 `uv run --no-sync pytest -q tests/test_generation_canvas_processing.py tests/test_generation_canvas_lifecycle.py tests/test_*file*.py` 38 通过、17 跳过，另跑画布音轨、手选帧、视频帧三组 9 通过。`uv run --no-sync pylint app` 仍有既有 projects.py:244 E1101、chapters/tasks.py:431 R0916。未覆盖真实账号、全部年代和中断时序，无 UI 或公开契约结构变化。自动审批拒绝附带集成合并的组合命令，本票证据基于上述起点。
- 含 22 的集成基线 `a1e2e0603` 合入 26，隔离目录 `/private/tmp/s12a-env/t98.gHHSNR`，41298 Chromium、51298 后端、真实 Worker 与本地受控提供方。依次执行 fileCanvasDeletion.mysql.mjs 样本 d2e84b3b、fileProcessing.mysql.mjs 当前版本样本 a83fb2f3、fileCanvasReturn.mysql.mjs 样本 5ba0b051，删除后重开、处理成果保留与重选、画布回查定位及 40 组入口布局通过。前端 typecheck 通过。后端与 26 原提交一致，复用票内后端及旧版本建样验证。
