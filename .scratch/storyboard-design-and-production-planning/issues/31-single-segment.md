# 31: 单段直配与能力组合

**What to build:** 单段可行时直接保存制作位置和配置，不为规划调用视频服务或智能助手。（S09a 用户故事 73、74、75、76、78）

**Blocked by:** 02, 03

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　E-02、E-03

- [ ] 对一镜单段和人工给定的明确安排，使用实际模型能力核对类别、模式、分辨率、画幅、时长、声音及参考组合，直接保存可行位置。
- [ ] 分别核验连续时长边界和离散秒数。全局允许但当前模式或分辨率不支持的组合不能采用，定位不成立条件。
- [ ] 必要时长或模式不明时暂停有关规划，未声明可选能力及未知费用标明未知，不据模型名称补值。
- [ ] 无需视频凭据即可规划。公开重读对应拍法、用途与承担范围，位置不依赖生成卡、文件名或执行次数，直配无智能及媒体调用。

## Comments

### S09a 直配与能力专项

02、03 已在起点 041e55648。按 E-02、E-03、故事 73～76 和 78，沿用已确认的真实浏览器、方案 PUT 与 GET、隔离库无模型 V1。浏览器发现入口、重开和回执差异，独立读取任务、画布与受控调用增量。公开 API 用真实能力检验边界、失败原子性和修订重放。两者均不证明供应商实收、费用或未知能力可执行。

- 31.1　首败是方案 PUT 拒绝 plan_video，422。修后单镜保存、独立重读一致。人工安排两个位置，承担 0～2、2～5 秒，分别生成 2、4 秒。重放首次 409，修后同修订同稿返回已有成果。无效镜头、拍法、模型、画幅、声音开关、参考组合、重复位置及范围缺口拒绝。
- 31.2　首个反例把离散 [5, 8] 之外的 6 秒错误采纳，200。修后 422 且 GET 仍是原修订。再设 720p 允许 2～4 秒而 1080p 允许 5、8 秒，前者的上下限均通过，1、5 秒均拒绝。模式不支持和未声明分辨率分别定位。复用 video_planning_seconds、canvas_video_ratios 与 video_mode_reference_issues。
- 31.3　复用 03 的已选能力，删除模型、类别不符或无时长不能新选，当前模式不支持不能直配。费用未知，未指定声音保留 null。仅记录预期参考种类，实际绑定与提示词正文另验。
- 31.4　隔离 SQLite、无凭据 OpenAI 合成模型，公开保存及重读均保留镜头、主拍法、用途、范围与配置。浏览器沙箱监听受限，授权后首败为无「直配视频」。补后章 232d0022、方案 c148aa87，合入 5d617d754 后章 89b326a0、方案 fc3ec159，均为修订 3。空厂 4.5 秒，目标 viduq2，计划生成 5 秒。桌面及 375 宽另一会话重开，任务、画布、analysis_calls、direction_calls 和 media_calls 无新增。仅核对浏览器单段，人工多段通过 API。未作阶段视频请求正向对照、真实模型语义、实际费用与未观测用量验证。

共享 0cf2fc495 在 backend/app/schemas/studio/production_position.py 提取与 S10a 6879e3383 相同的 ShotProductionPosition。只读核对，未合入其他会话。合并时 generation_canvas.py 导入此类并去掉同名内联定义，重取 OpenAPI 及客户端，回归两侧镜头内编号唯一及位置重排。45e9156cc 增加 PlanSave.plan_video、PlanRead.video_positions、VideoPosition、ShotProductionPosition，fca4717f9 接入。旧方案空列表，沿用方案 JSON，无迁移。样例见 test_direct_position，主拍法 approach_id 取 shot_id，position 内用 position_id、purpose、start、end、intent、handoff，外层 start_seconds/end_seconds 表示镜内范围，seconds 表示生成时长。不建卡，未验证画布交付、备选拍法、改模或拆合后的迁移。

复建与复验。使用本树无 .env 环境，backend 执行 `uv sync --frozen --offline`，根目录 Node 24.22.1 执行 `pnpm --dir front install --offline --frozen-lockfile`。每次同步用 backend 的 FastAPI TestClient(app).get('/openapi.json') 成功响应原字节写入 front/openapi.json，写完后在根目录 `pnpm --dir front run openapi:gen`，去除生成器额外空行。与 77339c41e 仅上述四个 schema 不同。无共享执行或库表改动。

- 合入 77339c41e 后 backend 下 `.venv/bin/python -m pytest --noconftest -q tests/directing/test_plan_video.py tests/agent_validation/test_plan_split.py` 15 过。此前全量 `.venv/bin/python -m pylint app` 检出一处 R0916，简化后针对四个改动的生产模块重跑 10.00，通过。未重跑全量 Pylint 与全仓测试，留集成回归。
- 根目录 `pnpm --dir front run typecheck` 通过。ShotVideo 和 ShootingPlanName ESLint 通过，PlanShots 仍有三处基线已有的 != null，未改。空闲 37131、38131，根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --video`。补验未知提示词限制时宽泛定位曾命中两个 fieldset，限定主拍法组后章 d9b46e21、方案 f0bdc4f5、镜头 6af46e3b 修订 3 通过。五次运行的临时浏览器目录和进程已清理。Vite 基线 CSS 嵌套等警告仍在。
