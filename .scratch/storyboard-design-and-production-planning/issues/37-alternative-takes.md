# 37: 备选拍法与独立分段

**What to build:** 分别保存整镜或连续段的替代安排，区分拆镜、分段和备选，不重复计时。（S09a 用户故事 49、78、79、81）

**Blocked by:** 22, 33

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　C-08

- [ ] 同一镜头分别新增备选拍法、拆制作片段和实际拆镜，核对镜数、片段数、主拍法及总播放时长各自正确。
- [ ] 整镜、单段或连续多段可有替代安排，备选独立设接点与分段，不把备选计入主线时长。
- [ ] 遇到不明确、交叉、嵌套或部分重叠范围先要求整理，不能自动并入主拍法。
- [ ] 查看备选不切换，主动切换前显示前后衔接与相关影响。取消和重开保留各自安排及正式选择。

## Comments

### 票树验收（起点 c3d6e8bdc）

1. API 通过。在 12 秒跟拍上按 0、4、8、12 秒排 3 个主位置，加备选仍 1 镜 12 秒。按同镜第 4 秒实际拆镜得 4 秒和 8 秒两镜，原镜退役。初次返回残留 3 条原镜视频位置，dcb6d1ca5 改为重读时过滤，历史仍保留。
2. API 通过。最初 3 个用例均因 plan_alternative 为额外字段收到 422。整镜另设 5 秒接点，单段 b 另设 5 秒接点，连续 bc 合为一段，重放不加修订，主安排不变。
3. API 通过。首次 ab 与 bc 交叉仍可写，修后交叉、嵌套、断开、反序、未知位置、替代终点不符、复用编号、主范围变动均拒绝，重读无变动。
4. API 通过。切换最早误入镜头修改并收到 409。修后同一范围仅一份正式选择，其他不相交范围保持，允许恢复主拍法。浏览器首轮加载超时，重试首败找不到新增备选拍法，修后 4.5 秒主拍法分段又合并，另存两段备选，查看、取消、确认、重开和另一会话 375px 独立重读通过。补验切回时发现缺正式段数展示。

公共契约 d175c833c，无迁移。原 plan_video 和 video_positions 保持主拍法，已有方案 alternatives 默认空。先为同镜保存主位置 a、b、c，再用可选 plan_alternative 传 source_ids=["b","c"] 和 positions，均用镜内 4 至 12 秒范围、同一镜头 UUID 与另一拍法 UUID，位置遵循原视频能力与接点约束。choose_alternative 传该 approach_id 及 selected 布尔值。消费者按 selected 替换连续主位置，不相加。当前从已规划视频主位置新建备选并保留各版本，不含实际连播和选片。需与 S10a 联验。未跑全仓或 MySQL，未验证真实语义与费用，未观测用量未知，阶段视频正向对照另验。

无 .env 票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。从 tests.agent_validation.test_shooting_factory 导入 Replies 和 observe，用 tests.simplification_baseline.workload(Replies(), provider_handler=observe) 的隔离 client.get("/openapi.json", timeout=70) 成功响应完整写入 front/openapi.json 后 pnpm --dir front run openapi:gen，清除生成器额外空行，核对差异仅 PlanRead、PlanSave、AlternativeChoice、VideoAlternative、VideoAlternativeRead。

- backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_alternative.py tests/agent_validation/test_plan_margin.py tests/agent_validation/test_plan_split.py tests/directing/test_plan_video.py，22 项通过。
- 补验 4 通过。根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --alternative。方案 08c8b02f-048e-456b-a999-740d3246aa07，镜头 1ef08d10-6159-4bf9-9f79-48cf4ae82b2c。重开后正式两段，切回主拍法再选备选，第 9 版独立重读一致。准备身份分析后，任务、画布、分析、方向及媒体调用无新增。既有 Vite 警告未改。
- backend 运行 uv run pylint app，沙箱无法打开 uv 缓存，获准重跑 10.00。根目录 pnpm --dir front run typecheck 和 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{ShotAlternatives,ShotVideo,ShootingPlanName}.tsx 通过。37137、38137 已释放，五次浏览器临时目录与本票临时日志已清理。
- 自动审批把本会话集成分支识别为其他会话，拒绝组合提交与同步操作。仅在票分支独立提交，未合入集成最新 8c330ae4b。合并代理需重取 OpenAPI 并复验本票及人物参考图等共用方案读写。

### 集成复验

7f6ca0aa7 合入 37da1d36c。主拍法、备选及智能接点共用 validate_video，保留只读能力核对。按上述隔离 workload 重取契约，仅上述五个模型变化，临时生成客户端忽略空行后相同。前端 typecheck、上述三份组件 ESLint 及三份生产模块 pylint --persistent=no 10.00 通过。

无 .env 的集成树 backend 用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{alternative,margin,split,handoff,staging}.py tests/directing/test_plan_video.py`，24 过。上述浏览器入口分别运行 --alternative（方案 1570c521 修订 9）、--handoff（方案 728d14d4 修订 5）和 --images（方案 18654836 修订 2）均通过。三条路径分别验证，未验同一方案组合。
