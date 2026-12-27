# 14: 选模与只规划

**What to build:** 明确选模优先，核对可用能力，无模型可手排，单段可行时直接验证。（S10a 用户故事 27、28、30、33）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开编辑、保存及预检入口验证，使用隔离 MySQL、文件存储和已核实的模型能力。对照有效输入与诊断，确定性操作不调用模型。

**规格对照**　C-01、C-04

- [ ] 分别以明确模型、仅有可用默认模型和无可用模型打开「只规划」，先用明确选择，无模型可保留手工安排。
- [ ] 按已核实的模式、时长档位、画幅、分辨率、声音、参考组合与数量以及正文限制判断可行性，不按模型名称推断。
- [ ] 已有有效安排优先复用，整镜可拍或已给出分段时直接验证，不启动智能规划、建卡或制作。
- [ ] 必要能力未知时只暂停相关位置，给出换模、调整或暂留设计等可行去向，保存规划时依据。

## Comments

复用 09 的真实浏览器及公开编辑、保存与预检边界。浏览器可发现选择优先级、可行性诊断、重开及确定性操作误调用，无法验证真实模型语义、费用与供应商未声明限制。首测在镜头详情等待「只规划」超时。接入后最初夹具缺少媒体调用计数，开启受控视频夹具后保留零调用断言。

独立契约提交 235e2c96f 在 backend/app/schemas/generation_canvas.py 增加可选 ShotProductionPosition.video_plan，并同步 front/openapi.json、生成客户端 ShotProductionPosition、ShotVideoPlan 和索引。旧文档省略，规划快照仅供复核，执行仍读取实时能力。无迁移。合并后需重建组合契约并验证备选拍法与制作位置切换。

Node 24、Chrome、空 MySQL 8.0.39 库 jellyfish_check_s10a14_ 加随机后缀。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 为独立 Python 和 mysql+aiomysql 本机隔离库，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 node front/tests/shotPlanning.browser.mjs。脚本使用独立临时文件目录、19314 和 18314 端口。画布 52b8611566e754c797724bf7eaaaabb6 通过。禁用视频提供方后保留手工整镜，恢复后默认 planning-default，明确改选 planning-alternate 后重开不变。无效快照、错误用途返回 422。两个片段保留异模和交接，第二段 720p 由 5 秒改 6 秒只提示该段，改回后公开 compile 和 precheck 正文均为「站定」，只有 linked 一个执行节点，文本、验收与媒体调用均为空。新增组件 ESLint 通过。

未逐项实测声音、画幅和参考组合变更，现有规划能力没有给出独立的视频正文长度上限，已关联正文以保存版本的公开编译为据，换模后无法核实会提示原卡预检。同位置多张尝试仅取首张辅助核对，未改动任何生成卡。未验真实制作、其他配色与窄屏。保留原始验收清单。

同步 13 与 11 后重建 OpenAPI 和客户端，相对 a9a959945 仅 ShotProductionPosition 与 ShotVideoPlan 两个 schema 变化。参照 S09a 4b248300c 明示费用及提示词限制未知、未指定声音，沿用 videoOutputChoices 和按分辨率的时长档位。合并 S09a 的共享位置提取 0cf2fc495 时须保留可选 video_plan，并核对双方类型导入及生成客户端。未合入其他会话。扩展浏览器画布 e36dbc5a16a65fce8f255ced2a254c5c 重跑上述链路，并在整镜备选中独立只规划，重读当前拍法两段不变。前端 tsc --noEmit 与 ShotPlanning、ShotPositions、DesignCardEditor ESLint 通过。登记 shot-planning 浏览器回归。
