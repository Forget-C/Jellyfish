# 05: 镜头适用设计与例外

**What to build:** 查看共同要求、本镜拍法和局部例外，追到落实位置或待解决冲突。（S09a 用户故事 31、32、33、39）

**Blocked by:** 02

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　B-06、H-02

- [ ] 用夜入工厂样本从镜头查到适用的导演目标、空间、服装、道具、机位、运镜、光色、表演、剪辑及声音要求，能返回共同设计。
- [ ] 逐项区分本镜落实、他镜承担、留待制作、已确认例外和冲突，敲击时点及遮挡要求能定位到实际承担处。
- [ ] 只在当前镜头调整拍法或设例外，另一镜头和共同要求保持原值。共同方向冲突可转回所属设计核对。
- [ ] 共同设计变化、取消或改回原值后重读，仅标记实际生效内容改变的位置，不为查看另生成逐镜摘要。

## Comments

### S09a 独立验收

沿用 02 的真实浏览器和方案 PUT、GET，核对已采用来源、手工指定、回执和重开。4464a9bba 起步，aa1bfec98、d86aad62e 引入单镜决定，27e313665 合入 04 的 c5e20ebfa。隔离回环起初被沙箱禁止，批准后用独立 SQLite、文件目录和受控提供方。业务首败为公开回执缺 shot_designs，其后 apply_design 被拒 422，浏览器找不到「调整本镜落实」。修后结果如下。

- 05.1　在 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/directing/test_plan_video.py -q`。14 项通过。复用 test_shooting_night.initial_plan 的正式剧本和已确认林渡身份。mill 的 knock 镜头按条目、参与者和场次返回导演阐述与决定、长廊布局、黑衣袖口、铁锤握柄、低机位跟移与冷光、侧耳表演、保留停顿和敲击，排除 sea 场。共同设计返回入口在浏览器实测摄影，其余专业未逐一点击。
- 05.2、05.4　同一测试区分三次敲击，以第三次落点指定另一镜承担。改为留待制作、恢复、调序、删除该镜后，引用先待核对再恢复，调序仍按 UUID，删除后待核对。摄影局部例外保留门框遮挡，改为正面、取消、还原，只有已落实的摄影改变标记，第三声不变。另验冲突、无效来源、空说明、他镜自指、未知镜头。上游身份由实际 Worker 发一次受控文本调用，手动过程无新增请求。只验证到镜头与要求，H-02 后续制作位置和正文保留待联验。
- 05.3　Node 24.22.1 和 Chrome 从根目录执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --design`，37105、38105。章 3a7bd65b、方案 16e8f2da、镜头 0ef39133，修订 3。从镜头回查 mill 摄影「固定全景」，单镜改为「平视跟拍」及「门框遮挡」，摄影不改。关闭重开和 375 × 768 独立浏览器上下文均读到例外，回执与重读一致。任务、画布和分析、专业、媒体调用计数无增量。无真实模型语义、费用及全阶段正向视频计数结论。
- 方案内 PlanRead.shot_designs 按镜头 UUID 返回生效来源，PlanSave.apply_design 接受其中的 source 和本镜决定。按实际内容指纹核对，不存专业摘要。无迁移，不改 ShotContent。独立回环 workload 获取本树 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，比对仅 PlanRead、PlanSave、ApplyDesign 和 ShotDesign 变化。根目录 `pnpm --dir front run typecheck` 通过。
- 合并后 backend 下 `uv run --frozen pylint app` 为 10.00。三个本票浏览器临时目录已清理。
