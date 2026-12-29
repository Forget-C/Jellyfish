# 34: 末帧未就绪的真实状态

**What to build:** 交付尚无文件的末帧提取关系，处理等待、失败和成功后分别预检。（S10b 用户故事 53、54、57、116）

**Blocked by:** 01, 03

**Status:** ready-for-agent

**规格对照**　F-03

**验收边界**　从章节「画布」进入 S09b 实际交付的配对画布，经真实浏览器、公开接口、隔离 MySQL 和文件存储核对。执行用实际 Worker 及本地受控提供方，按回执、实收和独立重读判定。

**取证**　操作前列出应保留、变更和禁止发生的结果及调用。区分准备、交付、制作与恢复，未知不计零。若本票改变智能调用、输入处理或接续，按 S01b 交接复建样本、覆盖及缺口，业务判定不依赖 Trace。

- [x] 待选、待提取和处理中无虚构附件、输出或临时代号，无法读时能定位处理。
- [x] 实际出片并提取可读，按有效绑定重核就绪，不改后段正文或自动发出请求。
- [x] 检查前段无产物时的初态与提取完成后的实际字节，不能用预设占位图或准备结果替代真实提取。

## Comments

### F-03 复建与修复

起点 `4d406d25b`，同步 `39c900535` 后复验。无 .env，每轮新建回环 Docker MySQL 8.0.39 空库 `jellyfish_check_s10b34_<时间戳>`（23401）、独立 TMPDIR 和媒体目录。以 Node 24、Chrome、ffmpeg、项目 Python 环境运行 `CANVAS_TEST_PYTHON=<python> CANVAS_BROWSER_DATABASE_URL=<隔离库> CANVAS_BROWSER_MYSQL_STARTUP_MS=90000 node front/tests/planShot.browser.mjs --pending-frame`，Vite/API 23402/23403。真实 Worker 仅连本地受控提供方。预期保留两段关系和后段正文，仅前段生成一次，提取和重试不得自动生成后段、改写或验收。

首次失败时已采用动态来源，前段尚未出片，预检定位到来源卡却只报「引用的来源位置暂无实际输出」。编译时沿用 OUTPUT_MISSING 和原定位，按处理状态显示等待源视频、等待选帧、媒体处理中或实际失败原因。第二轮处理任务入队早于解码，过早解除故障导致直接成功，改为显式重试才允许真实解码。补验人工候选时，测试曾误读任务列表 id，按公开字段 task_id 更正。

### 复验记录（编号取本轮前八位）

- 准备仅章节分析 eb7aa03a 一次，媒体零次。章节画布首交方案 7a2fa84f 修订 3 至 bed3ae9e 修订 1，镜头卡 b4e5fa7e 含两段，未遗漏。交付前后任务和调用不变，运行为空，前段无原件，提取卡仅有 waiting 状态。
- 公开保存两段正文，未采用时阻断。采用末帧为后段首帧，等待、处理中、失败、改用待人工选择的候选时均无预检令牌、附件、使用项或映射，正文保持「接上镜转身」。来源无可用文件、结果集或临时代号。
- 前段运行 997c914e、任务 a849534f。受控端收到 viduq2 文生视频「敲门三声」8 秒 16:9 720p，创建、查询和下载各一次。原件 0b84de4e 共 3840 字节，前 79 帧红，仅最后一帧蓝。
- 首次提取 d2581f80 在解码处注入失败，预检可定位来源并显示任务处理失败。公开重试 9dee8993 成功，下载 PNG 380 字节与从上述原件独立解码的第 80 帧逐字节一致。切换至未确认的人工来源仍阻断，恢复动态绑定并从章节重开后首帧指向 9dee8993。共四任务、一次运行，后段无请求。
- S01b 18 仅补充预检诊断与回归，无新增智能调用、输入转换或接续，未验证 Trace、Phoenix、真实外部服务和后段制作。无迁移、OpenAPI 或生成客户端变化。全量及同版联验留给集成。
- 校验通过 `pnpm --dir front run typecheck`。环境无 uv，以项目虚拟环境执行 `python -m pylint app` 得 10/10（缓存写入受限），`python -m pytest -q tests/test_generation_canvas_{processing,images,runs,compiler}.py` 合计 98 通过。12 条 MySQL 用例初次跳过，另库 23404 首次缺 providers 表，换新库执行 `python -m tests.isolated_mysql migrate` 后以 `python -m tests.isolated_mysql pytest -q -k mysql tests/test_generation_canvas_{images,runs}.py` 全部通过。
