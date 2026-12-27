# 38: 分段混用模型与换模复核

**What to build:** 各段可用不同模型，按变化复核时长、画幅、声音与能力，保留有效成果。（S09a 用户故事 72、73、74、75、80、90）

**Blocked by:** 33

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　E-02、E-07

- [ ] 同镜不同段分别指定模型，说明混用对画面和承接的影响。重排保留原选择，只有主动要求时统一。
- [ ] 改变时长、画幅、声音、参考组合或正文限制，分别定位受影响的接点、构图、输入和表达，保留无关决定。
- [ ] 区分接入变化与能力失效。只缺视频连接或余额不重做创作，读取失败不清空原值，不能满足硬条件可退回设计。
- [ ] 核对受理依据与采用时实际能力，条件变化只阻止相关采用，不自动重写已采用内容或受理输入。

## Comments

38 从 9771423d9 起，33 的稳定位置、段内安排和接点可用。同步 01559c249，保留 --spans 和 --mixed 各自端口。沿用已确认浏览器、公开 API、无模型 V1 与 35 的受控接点回放边界。保留原分母。

1. 样本通过。首次混用报 422 要求同镜同模型。6db423058 放开多段同模限制，按原 VideoPosition.model_id 读各自能力，如 0–2 秒 first、2–5 秒 other。单段直配仍按场次，已选位置可保留原值。V1 交换两个位置与时间范围，原编号和模型对应不变。浏览器首败找不到更换按钮，da7cb2248 增加分段选择、混用画面与承接风险提示、显式统一。章 fd4783f8、方案 c5cd3d87、镜 33345cb3 修订 7，重开再保存各段一致，主动统一只改第二段模型。任务、画布、分析、方向和媒体调用计数无增量。
2. 部分通过。API 将第二段改为不支持的时长、声音、画幅、参考或不存在模型，逐次 422 指向 late，独立 GET 保留原方案。逐段显示能力条件与不兼容选择。视频能力契约未声明提示词正文限制，保留未知，正文变化和已采用提示词待后续编写、采用联验。
3. 样本通过。无凭据可规划，停用后保留已有选择，拒绝在另一个位置新增。原报错误指 left，改为定位新增的 right。合并保留已选模型原报 422，按位置与模型共同核实后通过。可选场次仅留设计，不删除原安排。余额未独立模拟。
4. 部分通过。复跑 35 接点任务受控 Worker，用意图、受理位置和范围核对实际输入，受理后撤去所需 5 秒档，采用被拒且独立重读一致，恢复后原任务可采用。任务中变化也被拦截。混模分段分别计算候选时长，禁止跨不同配置合并。受控用例本身是单模型，未独立覆盖混模智能采用或正文。未跑真实模型、MySQL、全仓、视频正向对照。真实语义及费用未验，未观测用量未知。

无迁移、路径、字段或生成客户端变化。共享选择器仅在本入口隐藏空值，其他调用沿用原行为。PlanShots 原三处 eqeqeq 首败，改为数字判断保留 0。复建在无 .env 独立树用 Node 24.22.1、pnpm 10.34.10 执行 pnpm --dir front install --offline --frozen-lockfile，backend 下 Python 3.12.7 执行 uv sync --offline --frozen。backend 下 `.venv/bin/python -m pytest --noconftest -q tests/directing/test_plan_video.py tests/agent_validation/test_plan_{model_changes,handoff,split}.py` 17 过，`.venv/bin/python -m pylint app` 10.00，沙箱未能写 pylint 统计缓存。根目录 pnpm --dir front run typecheck 和三个变动组件 ESLint 通过。端口 37138、38138 空闲时执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --mixed`。补充能力读取中断后首轮精确文本定位超时，增加独立警告元素。同步期间 Vite 热更新中断一次章节入口。

同步 40 后，12 个 API/V1 用例通过，test_plan_staging.py 在沙箱回环受限，获准重跑 1 过。浏览器冷启一次构建取消并停在 Vite 清理，终止该票残留；沿用 60 秒导航超时后，断网警告与禁存已通过，取消按钮精确文本定位超时，改用允许字间空格的角色定位。最终 --mixed 章 9016003d、方案 08f21732、镜 85474716 修订 7 全程通过，含中断保留、恢复后重开、两次独立重读和副作用检查。Vite 既有 CSS 和动态导入警告仍在。七次临时运行目录与日志已清理，端口释放。保留票树与锁定依赖。
同步 36 至 4d2aa0f7b，保留 --local-handoff 与 --mixed 端口，node --check front/tests/planShot.browser.mjs、typecheck 和 plan_video.py 单模块 pylint --persistent=no 通过。backend 执行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{handoff,model_changes}.py tests/directing/test_plan_video.py` 14 过，含局部与整镜接点。同步 36 后未重跑浏览器。
