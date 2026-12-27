# 64: 复用正式分镜新建方案

**What to build:** 按类别复用有效镜头和规划，授权、候选与实际正文不自动复制，副本独立保存。（S09a 用户故事 79、100、121、126）

**Blocked by:** 13, 37, 50

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　H-04

- [ ] 从已有方案选择部分正式分镜和仍适用的片段规划建立副本，预览目标剧本对应及资产资格，未选拍法不自动带入。
- [ ] 副本中确认镜头、位置和真实使用独立保存，未决候选、在途任务及未用授权不复制，实际正文和画布局部成果不自动带入。
- [ ] 分别修改副本与来源，再放弃允许放弃的来源，另一方案有效成果及其共享文件仍可查，不反向同步。
- [ ] 复制、核对和重开不触发模型、媒体或画布任务，引用资格不足时指出受影响位置，不伪造来源。

## Comments

### S09a 实施与复建

起点 d8fe4bf91，13 的正式镜头、37 的主备拍法和 50 的正文引用已能通过方案读写独立核对。公开契约 c0679b96b，界面 237a04491，同步 67 后 2289092f4。故事 79、100、121、126 和 H-04 沿用确认边界。浏览器看实际选择和重开，公开 API 对照回执、方案、文件、任务，V1 无模型覆盖正反例。仅看页面不能证明无外发，另对照隔离提供方及媒体计数，无法推论真实语义与成本。

- 64.1 样本通过。POST 方案 /copies 可选 preview=true，只核对不落库，正式创建再次校验。PlanCopy 新增可选 shot_ids、still_shot_ids、approach_ids。如只给 shot_ids=[镜头 UUID]，只带正式镜头。图片和外部位置按镜头成组选择，视频按完整主拍法和明确选择的备选复用。省略新字段沿用旧复制和重放语义。首败 422 拒绝新字段，接入后预览 GET 副本 404，创建后回执和独立 GET 一致。视频首败空数组，复用现有 save_video 后验证仅主、主备同选、孤立备选、缺镜头、重复镜头、未知拍法。换正式稿用 map_script 核对安全条目，另稿组合未单独实跑。
- 64.2 样本通过。五个图片及外部位置重读，已写正文排除。五镜只选最后一镜，已采用正文及原有任务、候选映射不随副本，来源仍可读。在途瞬间及未用授权未单独构造，按正式字段白名单核对，不以此签收执行并发。
- 64.3 样本通过。副本改为特写，来源独立解除参与者用图，释放来源编辑权后按 discard-preview 放弃，来源 404，副本重读不变，文件只有副本对应镜头的一处真实使用，删除返回 409。
- 64.4 样本通过。首次构造反例被原编辑校验拒绝，改用原先已固定且场次选图后来改变的真实位置。首败 422 无位置，修后指出镜头和 right，未将失效场次图冒充本镜新选择。受控提供方原有 73 次文字请求，核对到删除不增加。浏览器首轮剧本选择等待超时，重新进入列表，次轮命中隐藏选项，改查可见文字分镜区域。同步后来源 072ad3e9 已选备选，副本 4f80f74a 修订 1 仅有主拍法，创建、重开、独立读、来源读一致。方向、分析、媒体请求和任务、画布均无增量。阶段视频正向对照、全量及隔离 MySQL 留集成复验。真实费用未验证，未观测用量未知。

复建用无项目 .env 独立票树，Python 3.12.7、pnpm 10.34.10，浏览器 Node 25.9.0，沙箱检查 Node 18.20.8。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 内用 tests.simplification_baseline.workload(iter([])) 的 client.get('/openapi.json', timeout=90) 成功响应完整写入 front/openapi.json 后根目录 pnpm --dir front run openapi:gen，去掉无关末尾空行。同步后深比较相对 866b721b9 仅 /copies 与 PlanCopy，未改数据库。

```sh
(cd backend && unset JELLYFISH_TEST_MYSQL_URL && .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_still.py tests/directing/test_plan_video.py)
(cd backend && unset JELLYFISH_TEST_MYSQL_URL && .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py)
(cd backend && PYLINTHOME=$PWD/.venv/pylint .venv/bin/python -m pylint app/services/chapters/{shooting_plans,plan_copy}.py app/schemas/studio/shooting_plans.py app/api/v1/routes/studio/chapters.py)
pnpm --dir front run typecheck
pnpm --dir front exec eslint src/pages/aiStudio/project/ProjectWorkbench/tabs/ShootingPlanList.tsx
CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --copy-shot
```

13+1 通过，目标 Pylint 10，类型检查、ESLint、浏览器通过。沿用 Vite 样式、动态导入及 Node 弃用警告。37164、38164 启动前空闲，退出后已释放，隔离库和 Worker 随测试退出。
本票独立依赖、三个浏览器缓存、临时日志与 lint 缓存已清理。
