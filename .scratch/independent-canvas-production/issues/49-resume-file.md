# 49: 原成果分步恢复

**What to build:** 轮询、下载、保存或发布失败只续失败步骤，不再生成。（S10a 用户故事 80、81）

**Blocked by:** 46, 48

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　F-04

- [ ] 对已知远端任务分别在轮询、下载、文件保存和成果发布处中断并重启，能够说明已到达的最后一步。
- [ ] 保留原远端编号和已取得成果。能取回原件时重取，已有完整文件从保存或发布处继续，核对文件内容及归属。
- [ ] 每种故障对照恢复前后请求记录，查询和下载次数单列，实际生成总数不增加，回执和文件使用不重复。
- [ ] 远端明确失败或确实无法恢复时显示限制，重新制作等待用户决定，不跨过失效权限。

## Comments

S10a F-04 部分验证。沿用 46 的公开画布保存、预检、受理、运行重读、文件详情和实际 Worker 边界，48 的发布事务在生成结果集写入时注入一次数据库故障。使用合成独立画布、受控 HTTP 传输和独立内存文件存储。重启为更换 Worker 实例并执行启动维护，不覆盖操作系统强杀或真实对象存储、真实供应商语义和费用。

- SQLite 首败为下载断线直接 finished / result_failed。修复后 SQLite 与隔离 MySQL 首轮共 10 过、6 败，下载、保存和发布中断时画布仍显示 polling。修正进度同步后，保留远端成功状态和任务号，原成果收取最多再试三次。优先使用已登记或已上传文件，缺字节才按原编号刷新下载地址，不持久化临时下载凭据。未改迁移或公开结构。
- 逐例按生成、查询、取消、下载计数。轮询断线 1/2/0/1，下载断线 1/2/0/2，上传已成功但回执丢失 1/1/0/1，发布事务回滚 1/1/0/1。恢复后公开运行仅一条原任务及单一可用输出，按任务及位置核实原字节。远端明确失败 1/1/0/0，下次调度空闲，保留错误。
- backend 下为临时 MySQL 8.0.39 独占空库 jellyfish_check_s10a49_随机后缀设置 JELLYFISH_TEST_MYSQL_URL，python -m tests.isolated_mysql migrate 后运行 python -m tests.isolated_mysql pytest -q tests/test_canvas_submission_recovery.py。原轮询断线用例首轮通过，修后新库追加 -k 'mysql and (download or save or publish or failed)' 4 过、12 未选。两容器已停止。修后 SQLite -k independent 8 过。以上早于追加文件用途断言。
- 暂未逐点验证恢复时撤权、连续失败达到上限及多位置混合恢复。完整阶段回归由集成线核对。
- 追加用途断言时误按项目画布期待 generated。对 test_{canvas_submission_recovery,generation_canvas_video,generation_canvas_images,remote_media_task_events}.py 执行 pytest -q -k 'not mysql'，115 过、14 未选、6 败，其中 4 例为此断言。按独立画布实际归属改为仅一项 (None, canvas_history)，复验 SQLite independent 8 过，另起同版隔离库用 -k 'mysql and (poll or download or save or publish)' 4 过、12 未选，容器已停止。另两例 test_image_revoke_while_downloading_preserves_only_registered_history 在未改动的 737e483d1 归档后端同样复现，851 行预期保留 1 项实得 0，交集成线处理。uv run pylint app 及后续修改的三个模块复检均 10.00/10，git diff --check 通过。
