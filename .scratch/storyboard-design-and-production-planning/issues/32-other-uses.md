# 32: 图片、外部制作与纯声音

**What to build:** 分别保存起始图、结束图、关键画面、独立图片与外部要求，纯声音可只保留设计。（S09a 用户故事 35、77、78、90、127）

**Blocked by:** 02

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　E-08、H-01

- [ ] 同镜分别规划起始图、结束图、关键画面和独立图片，按用途及位置分别保存，已有适用素材可复用。
- [ ] 外部制作可仅保存要求和来源。黑场、纯声音及后期表达可仅有设计说明，不强配视频、首尾图或验收任务。
- [ ] 缺视频能力时保留手工安排，不虚报可执行。无解时可保留设计、选择外部制作或返回调整。
- [ ] 退出重开对照各位置、来源和待补项，既有镜头和预计时长不变，无隐式生成。

## Comments

### S09a 32 独立验证

从 85c01f383 继承 02。契约 9dff16ffc，实施 de7df5bf2，同步 635d92495 后为 a2be6e110。保留原验收分母。

1. 通过。E-08 同一主拍法分存 start_frame、end_frame、key_frame、image 和 external 五个位置。浏览器从项目选择器复用本机合成 mill.png，独立 GET 验文件 ID，其他三项待补。V1 首败为 plan_still 多余字段 422，修后无效镜头最初获 200，补主拍法、用途和要求校验后拒绝。非项目图片 409 不落库。
2. 通过。V1 黑场纯雨声七秒仅留设计即可保存，视频列表为空，外部可仅记要求与来源。后期说明沿用镜头文字，未单独执行后期制作。
3. 通过。V1 明确不选视频模型，五项安排独立保存并逐项重放，均不附视频或可执行标记。入口可取消和重新调整。
4. 通过。浏览器首败找不到「图片与外部制作」，后续测试误用 mill.png 定位，按文件库展示名 mill 修正。合并后样本方案 ba97ac39-c432-4867-8a2b-52fed6090ac0 第 7 版，镜头 819fce96-f682-406e-a3fb-9d4e71887d76 仍为 4.5 秒。重开逐项核对范围、要求、来源和待补状态，另一会话独立重读一致。身份分析准备之后任务、画布、分析、方向和媒体实收无增量。阶段视频正向对照另验。

无迁移。共用 ShotProductionPosition.purpose 新增 image，原有用途不变。PlanSave 可省略 plan_still，例为绑定同一镜头 UUID 的 shot_id 和 approach_id，加上 `position={"position_id":"gate","purpose":"external","intent":"清晨空厂"}`、`source="外拍组"`。PlanRead.still_positions 默认空。项目图片仅作计划来源，保存时复用 require_plan_image 核验。39、47 尚需联验正式引用、删除保护与并发。未跑全仓、MySQL 或真实模型，真实语义与费用未验，未观测用量未知。

无 .env 独立票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 运行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。隔离 workload(Replies(), provider_handler=observe) 用 client.get("/openapi.json", timeout=70) 成功后写入 front/openapi.json，再 pnpm --dir front run openapi:gen。同步解决 PlanSave、保存分支、ShotChange 和浏览器参数冲突后重取，仅上述三个 schema 及 StillPosition 有差异，清除生成器额外空行。

- backend 下 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_still.py tests/directing/test_plan_video.py tests/agent_validation/test_plan_margin.py tests/agent_validation/test_plan_split.py tests/agent_validation/test_plan_shots.py::test_manual_limit_without_model` 合并后 18 过。合并前 uv run pylint app 10.00，合并后四个变动模块 pylint 10.00。
- 根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --still` 合并前后各通过。回环端口首次沙箱绑定被拒，获准后运行。37152、38152 已释放，四次浏览器隔离目录和 lint 日志已清理。既有 Vite 警告未改。
- pnpm --dir front run typecheck 通过。pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{ShotStill,ShootingPlanName,ShootingPreparation}.tsx 通过。另查 PlanShots.tsx 仍有基线的三处 eqeqeq，在起点行 63、130、232，与本票无关。
- 同步后交叉复验 backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py::test_paired_corrections，1 过。
