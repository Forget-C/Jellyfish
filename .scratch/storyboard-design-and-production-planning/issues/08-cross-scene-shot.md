# 08: 跨场长镜与交叉呈现

**What to build:** 一镜跨场或关联不连续剧情，分清剧情、镜头呈现与拍摄顺序。（S09a 用户故事 27、28、29、30、38）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　B-04

- [ ] 一镜连续穿过两个剧本场次，保留整体意图、各场实际声画范围及交接处，场界不强制另起一镜。
- [ ] 用交叉叙事、回忆及转场关联不相邻剧本位置，从镜头能查各出处，从同一剧本位置能找多镜。
- [ ] 调整呈现及计划拍摄顺序后分别核对剧本场序、剧情时间和镜头顺序，任务先后不改变剧情因果。
- [ ] 重开后环境与反应镜头可按表达目的成立，只关联实际涉及的动作和事件，不虚构剧本引句或修改分场。

## Comments

### S09a 独立验收

04 的 c5e20ebfa 上沿用已确认的公开方案 PUT、GET 和浏览器入口。5b3251c9d 新增方案镜头的可选 source_ranges，按已有正式条目 ID 记声画范围 scope 和交接文字 handoff。新建或改为多处关联须覆盖全选，旧稿未填时仍能读取，单处默认空映射（下方补验后空映射不出现在回执）。条目顺序由 item_ids 决定。共享 ShotContent 不变，无迁移。通过本树 FastAPI TestClient 取 /openapi.json 后执行 pnpm --dir front run openapi:gen，合入 05 的 8b01410bd 时重新取契约并保留两票用例，1b93e0c24 相对 05 仅变 PlanShot、ShotSourceRange 两项 schema。

- 08.1、08.3、08.4　在 backend 执行 `uv run --frozen pytest --noconftest tests/agent_validation/test_plan_shots.py -k without_model -q`（实跑锁定环境 .venv/bin/python -m pytest），2 项通过。首败为新增范围 422，修后多出未选条目仍获 200，再修后范围多项、漏项和空白均 422，失败后重读未变。厂内到雨中保留门框遮满的交接和雨声先入，抬头反应只关联下雨。调反应镜到首镜再调门口先拍，正式剧本独立重读一致。仅改预计秒数时既有逐处范围保留。
- 08.1 至 08.4　在根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planCrossScene.browser.mjs`，Chrome、Node 24.22.1、独立 SQLite、媒体目录、37108 和 38108。首败为无追加剧本位置，修后一次合入热重载中断，稳定重跑章 a39f3948、方案 8ae6f724、修订 4。第一至第二场穿门连续长镜与第一至第三场汽笛转场回忆共用空厂，重排后重开，按第一场找到两镜，按第三场仅一镜，仍显示剧情时间昨日和拍摄顺序 1。原始三场和倒拍顺序不变，人工过程分析、专业设计、媒体请求计数无增量。此处未执行任务调度或核验真实语义、费用，视频正对照另验。
- 05 合并后 backend 运行 `uv run --frozen pytest tests/agent_validation/test_plan_shots.py tests/directing/test_plan_video.py -q`，15 项通过。`uv run --frozen pylint app` 10.00/10，根目录 `pnpm --dir front run typecheck` 通过。三次浏览器进程已停止并清理对应临时目录。
- 06 的 658c85f0d 合并复验。恢复 04 原始单条目预期后，手动时限用例首败为回执多出空 source_ranges。7009c838b 起空映射省略，旧回执测试原样通过。271336bd6 合入调度后，复跑上述 pytest 并加 tests/agent_validation/test_plan_staging.py 共 16 项通过，另跑无模型两项通过。跨场镜头同时有调度与声画范围，只改秒数且不提交两项仍保留。重取公开契约并在独立临时目录重生成客户端，忽略文件尾空白后各文件内容一致。前端 typecheck 通过，跨场浏览器重跑章 046b920f、方案 95fdd410、修订 4，临时目录已清理。
- 06 合并后再次运行 uv run --frozen pylint app，10.00/10。
