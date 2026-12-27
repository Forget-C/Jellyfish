# 37: 单卡受理与占用

**What to build:** 冻结实际输入和当时制作归属，同请求查回，同卡互斥，异卡独立。（S10a 用户故事 72、73、74、75、76、105）

**Blocked by:** 10, 36

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　E-07、E-08

- [ ] 受理时固定画布、卡、镜头、拍法、制作位置和有效输入，核对当时模型、适配后正文及参数、素材顺序、权限和授权范围。
- [ ] 同标识同输入查回原运行，改变输入或目标不得复用原授权。两个请求竞争同一卡仅一个取得占用并真实生成。
- [ ] 不同卡可独立受理，分清就绪条件与任务阶段。终态释放对应占用，其他运行观察不中断。
- [ ] 核对一次运行只含一张卡，多图仍按原顺序保留结果位置，转移卡片不改历史归属。

## Comments

S10a 部分验证，保留未验收项。10、36 已补验。复用公开 HTTP 预检、受理、原请求查回、重读运行与实际 Worker 边界。首败为移卡后查回缺少 card_id。7b964261f 从已有执行快照投影直接制作关系，新回执与运行历史记录受理时归属，更新 OpenAPI 和生成客户端，无迁移。合入 07 后重新导出，差异仅 CanvasRunAccepted、CanvasRunRead、CanvasRunProduction。

- 从 backend 运行 pytest -q tests/test_generation_canvas_{runs,shot_productions,images}.py tests/test_canvas_mcp_generation_runs.py，83 通过、11 跳过。后续新增双请求竞争用例。在独占的临时 MySQL 8.0.39 空库 jellyfish_check_s10a37_随机后缀指定 JELLYFISH_TEST_MYSQL_URL，依次 python -m tests.isolated_mysql migrate 和 python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_{runs,shot_productions,images}.py -k mysql，12 通过。临时容器已停止。
- 独立画布将图片卡从 shot-one 的 one-start 转移至 shot-two 后，原回执与历史仍指向 shot-one、one-start。同卡双请求并发为 200、409，失败指向胜方运行。真实 Worker 在受控 HTTP 传输收到一次生成，正文 Frozen prompt、模型 image-model、1024x1024、三图，查询、取消、下载各零，返回内嵌数据。结果顺序 0、1、2，终态后新请求可受理。该用例使用隔离内存文件存储。
- 尚缺独立拍法身份、真实对象存储、集中入口及助手一致性、完整授权与撤权组合、异卡同时外发的联合证据。真实费用和语义未验证。
