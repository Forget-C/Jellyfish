# 46: 外发断点与远端追查

**What to build:** 确认未发才恢复发送，可能已发查原请求，已知编号只续查原任务。（S10a 用户故事 78、80）

**Blocked by:** 37

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　F-02

- [ ] 分别在 Worker 确证未发送前重启、供应商受理后响应中断，恢复前重核资格。仅前一种可按原任务继续发送。
- [ ] 已知远端编号只查询该任务。没有编号但支持按原请求追查时查回既有受理，不以本地超时推断未发。
- [ ] 核实两个可恢复样本各自实际生成一次，查询调用单列，恢复后同一运行和文件可从公开入口查回。

## Comments

S10a 补验 F-02，依赖 37 的独立单卡视频受理已验证。复用已确认的公开画布保存、预检、受理、运行重读与文件详情，在真实 TaskClaim 领取后、实际 Worker 外发后分别切换 Worker 实例。身份服务不可用时两组均无新请求，恢复资格后继续。受控 HTTP 传输记录方法、路径、查询与原 external_task_id，隔离内存文件存储用于核实成果。未覆盖操作系统强杀、外部对象存储、真实供应商语义或费用。

- 首败为领取后切换 Worker，提供方收到零次，运行却进入 finished。accf1d706 在画布媒体领取时记下本次未发送凭据，持锁进入外发时清除。恢复只认匹配的原领取者。历史无凭据任务、外发未知及已有远端号均不会因此重新发送。无迁移和公开契约变化。
- 确认未发样本生成 1、按原请求追查 0、按远端号查询 1、取消 0、下载 1。受理后断线样本生成 1、按原请求追查 1、按远端号查询 1、取消 0、下载 1。两组均重读同一运行、任务、可用文件，查询只跟踪 original，忽略同时返回的其他任务。
- 在 backend 为 MySQL 8.0.39 临时独占空库 jellyfish_check_s10a46_随机后缀指定 JELLYFISH_TEST_MYSQL_URL，执行 python -m tests.isolated_mysql migrate 和 python -m tests.isolated_mysql pytest -q tests/test_canvas_submission_recovery.py。补充身份故障时遇一次 MySQL 秒精度下尚未到期的轮询，改为无可领作业时跨秒再调度并要求实际领取。最终 SQLite 和 MySQL 共 4 通过，临时容器已停止。
- 后端 pytest -q tests/test_{canvas_submission_recovery,generation_canvas_video,generation_canvas_images,remote_media_task_events,task_worker_access,approved_canvas_generation}.py -k "not mysql" 首轮 121 通过、7 未选、16 项因沙箱拒绝绑定回环端口而启动失败。获准使用本机回环后 pytest -q tests/test_task_worker_access.py --lf，16 通过。完整阶段回归由集成线统一核对。
