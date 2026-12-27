# 33: 手动分段与动作接点

**What to build:** 在同镜内拆合相邻片段，指定声画范围、时长和共享交接状态。（S09a 用户故事 38、49、76、78、81、83、86、87）

**Blocked by:** 07, 31

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　E-03、E-06

- [ ] 按动作或时间指定接点，手动拆段、合并相邻段、调整使用范围、时长与承接方式，始终属于原镜头及拍法。
- [ ] 逐段保留动作、对白、停顿、声画起止及承担次数。相邻处核对姿态、持物、机位、方向、光线、声音和动作进度。
- [ ] 明确安排直接校验能力组合，无法满足说明具体限制，不强改剧情、压缩表演或自动改写接点。
- [ ] 重开识别原位置及新旧对应，手工调整无模型调用，分段不会增加分镜数或把两段计作两种拍法。

## Comments

33 在 4b248300c 起步，已同步 60a47cfe1。07 的镜内声画和 31 的连续安排可用。沿用已确认的浏览器、公开 API、无模型规则边界。保留原分母。

1. 样本通过。任意段可从中点拆开，在保存前调整秒数、动作接点与承接方式。合并相邻两段沿用前段生成配置，外端状态保留。直接保存同镜同主拍法，未覆盖备选。
2. 样本通过。共用前段 end 与后段 start，承接方式记在前段 handoff。动作与运镜、对白、停顿、声音起止按镜内使用范围记录，次数未知留空。核对提示供人工判断，未自动推断语义。API 样例两次加一次，另插中段分别破坏左右端，均拒绝且重读保留原状。
3. 样本通过。沿用模式、分辨率、时长与参考组合校验。旧直配可无 segment，手动标注要求各段有说明、共享非空状态。首败新字段 422，独立契约 5764067d5 加 VideoPosition.segment 和 SegmentNotes 后通过。冲突原返回 200，修后 422，负次数和缺段说明也拒绝。无迁移。隔离 TestClient 取 /openapi.json 成功后写入 front/openapi.json，pnpm --dir front run openapi:gen，去除生成器无关空行，核对仅上述两项变化。
4. 样本通过。拆分左段保留原编号，右段新编号，sources 保留来源。浏览器首轮定位分段超时，更换逐段按钮后保存成功但重开超时，因默认字段导致回执不符。提交前补齐默认值后热更新及冷启均通过。冷启章 edbeaa74、方案 b9efbb36、镜头 c105de99 修订 5，4.5 秒一镜在 3 秒拆开，汽笛次数 1 和 0，重开合并为 1，独立重读一致。画布、任务、分析、方向和媒体计数无增量。阶段视频正对照另验，真实语义与费用未验，未观测用量未知。

复建使用无 .env 独立树，backend 下 uv sync --offline --frozen，根目录 Node 24.22.1 和 pnpm 10.34.10 执行 pnpm --dir front install --offline --frozen-lockfile。backend 下 .venv/bin/python -m pytest --noconftest -q tests/directing/test_plan_video.py tests/agent_validation/test_plan_split.py 共 15 过，.venv/bin/python -m pylint app 得 10.00。根目录 pnpm --dir front run typecheck 及两个变动组件 ESLint 通过。空闲 37133、38133 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --segments`。Vite 原警告仍在。四次临时浏览器目录、日志和进程已清理。无共享执行改动，未跑全仓、MySQL 或真实模型。
