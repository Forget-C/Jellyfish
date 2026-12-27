# 06: 逐人动作与交接

**What to build:** 同镜两位林渡分别保留动作、位置、持物和身份，跨镜递接只发生一次。（S09a 用户故事 27、34、37、54、92）

**Blocked by:** 02

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　B-07

- [ ] 同场两位林渡分别有局部称呼、出入时段、位置、视线、持物和动作，重开不按同名或同身份合并。
- [ ] 将递表、接住、观看分三镜呈现，核对前后持有者、左右手和交接时点，交接恰好一次。
- [ ] 工程师的眼镜经林渡转交，阿旧误解归属。分别核对所有权、转交、持有、人物认知和观众所知，不新增所有权事实。
- [ ] 仅被提及的人不自动出镜，空镜可无人。改变本镜调度不改章节身份、剧情事实或原文。

## Comments

### S09a 逐人调度专项

基线 3d074dc0d，从 103da9ed9 开始，已并入 04 的 c5e20ebfa。可复用契约 2705565e7 在 backend/app/schemas/studio/shot_content.py。共用 ShotContent 可省略 staging，保留旧响应形状。示例见 backend/tests/agent_validation/test_plan_staging.py 的四镜，方案参与者按正式剧本编号关联。交接是本镜安排，归属依据、人物认知和观众所知分开存为创作说明，均不写入事实。仅镜头设计和计划，不产生媒体或画布。方案校验 e5d45da99、编辑合入 d1e125f19、表单 086d32379。沿用方案 JSON，无迁移。使用本树 ASGI TestClient 读取 /openapi.json，pnpm --dir front run openapi:gen，去除无关空行差异。

- 06.1　公开 PUT 首败 422，未支持 players。补后对照遗漏默认空声音，且建方案本身改变待交付计数，已显式填空声音并在建方案后取章节快照。共用同一剧本对象的两位林渡以 left、right 区分，出入、位置、视线、称呼、持物和动作独立。浏览器首败找不到动作阶段，修后章 00afdde8、方案 ab0ae0a3、镜 36e1e91b，桌面与第二个 375 × 768 上下文重开、保存回执和独立重读通过。
- 06.2　交接首次 422，支持后重复登记仍获 200，已对相同剧本条目、同一对递接参与者及同物品描述拦截。递表、接住、观看三镜只在第二镜第二秒登记右手到左手，换拍法省略调度也保留。仅查明确输入，未验证跨条目同义描述或不同物品同名的语义。
- 06.3、06.4　第四镜工程师仅被提及，林渡转交，阿旧误认，观众只见转交。保存后章节读取与建方案后快照一致。重复、未知、仅提及、缺交接方、自己交给自己均拒绝。无人物空镜沿用 02 实测。未签收真实身份来源、模型判断和费用。
- 03.4 追加　无模型七秒镜头提交阶段与承接首败 422。补后改选与导演决定更新均保留原稿。
- 在 backend 执行 `uv run --frozen pytest -q tests/directing/test_plan_video.py tests/agent_validation/test_plan_{shots,staging}.py`，14 项通过。根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --staging`（37106、38106）通过。合成 SQLite、回环提供方、独立存储。身份准备一次受控文本请求，手写未增加任务、画布、分析、方向或媒体调用，阶段媒体正向对照另验。类型检查首败字段推断过宽，本树 TS 不支持 NoInfer，显式指定字段后 `pnpm --dir front run typecheck` 通过。
- 追加合入 05 的 8b01410bd。合并提交 5ac2fd282 以 Annotated 声明可选交接，消除 Pylint 将字段识别为 FieldInfo 的 E1101，`uv run pylint app` 无报错 10.00。按上列后端命令复验 15 过。重新生成，OpenAPI 相对 05 仅差 PlanShot、ShotStaging、ShotPlayer、ShotTransfer。浏览器追加 `--staging --design`，第一次入口加载超时，错峰后重开找不到方案，等待表单退出确认是 05 完整回执比较发现空字段与默认值差异。现提交前按契约规范空值，保留完整比较。章 fa68f8ca、方案 d3659efd、镜 8a1aa8ac 修订 3 联验通过，平视跟拍例外与两位林渡的递接同时保留。
