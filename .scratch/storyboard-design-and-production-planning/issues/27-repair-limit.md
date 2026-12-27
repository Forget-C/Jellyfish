# 27: 同一问题的修正上限

**What to build:** 默认修正一次，仅有新依据或实质进展且授权与预算允许时再试一次，重启不重置。（S09a 用户故事 65、67、70、120）

**Blocked by:** 26

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　D-07、I-07

- [ ] 同一操作内按问题实质、依据与影响累计。换措辞、换 Agent、改镜号、拆子任务、分批或恢复均沿用尝试次数。
- [ ] 默认只修正一次。分别以有效新依据、实质进展为条件，仍需授权、剩余额度和必要复查余量均足够才可再修一次，禁止第三次。
- [ ] 无进展、重复、被否决、无可行路径、额度不足或须人工决定时停止相应尝试，独立项仍可继续。
- [ ] 按工具反馈、实际请求和任务回执核对停止原因，业务可判定完成后无最后确认请求或外层重跑。

## Comments

### 单镜单次授权，D-07、I-07 部分核验

从已含 26 的 77339c41e 开始。公开契约 f2de91cf4 只增加 ShotReview.retry，可省略，例 `{"focus":"sound","shot_id":"<已保存镜头 UUID>","correction":"漏掉汽笛尾声","retry":true}`。未指定补漏时不得授权追加，无迁移。隔离 workload 首取 OpenAPI 超时，延至 70 秒后成功，响应相对起点仅 ShotReview 改动，根目录 pnpm --dir front run openapi:gen 后去掉本次新增的无关空行。

- 27.1 部分。单操作冻结一个镜头、专业、条目、原稿和邻镜，第二次 Deep Agent 沿用同一任务和工具，复用宿主已收响应和修正计量。回放相同 request_id 返回原任务。新 request_id 是另一次人工授权。未覆盖跨子任务、跨批次、改镜号和 MySQL 接管，不推断同义问题识别。
- 27.2 部分。初次补漏回执计零，追加授权首报 422，支持新字段后有进展仍只发三次。修后同一进展无追加授权三次，有授权六次，第二轮仍有进展也停止。独立复查给出本镜剧本新引文时首败只发三次，修后重复候选共五次。用共享预算核对上一轮输入输出规模及三次请求、一次工具和一次修正余量，各次外发仍受实际检查。共享 task_budget.py 仅冻结授权的 shooting_direction 多给三次请求空间。未压测极限输入、时间或额度耗尽。
- 27.3 部分。无效引文三次、重复提交五次、未获授权三次。保留原稿及此前候选，已解决直接停止。回执起初只提示人工核对，补充无进展、未授权及重复停止原因。工具响应限定原范围，未覆盖同操作多问题、独立继续或人工否决后的接续。
- 27.4 部分。受控提供方核对实际请求及任务分阶段修正次数，另核对方案累计七次。浏览器首次找不到追加授权，修后从五次至十一次，编号 6d1386d5-7bd3-4e0d-ad61-dd0ed6336e60 采用前重读未改，采用后只追加汽笛渐弱，无额外请求及媒体增量。未验证真实语义与费用，未观测用量未知。媒体正对照、共享全量回归和 MySQL 留集成。

复建使用无 .env 票树，Python 3.12.7 和 Node 24.22.1。backend 运行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。合成样本由测试创建，回环端口首次沙箱绑定被拒，获准后运行。

- backend 用 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py::test_local_correction -q 为 1 过。相同入口 tests/architecture/test_execution_boundaries.py 为 40 过。三份生产文件 .venv/bin/python -m pylint --persistent=no 为 10.00。
- 根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --inspect --adopt --correct --retry 通过，37127、38127 释放，两次浏览器隔离目录均清理。pnpm --dir front run typecheck 和 ShootingPreparation.tsx 的 ESLint 通过。
- 自动审批拒绝 git merge --ff-only codex-s09a-storyboard-planning，理由为引入其他票据成果。最新 60a47cfe1 非本票祖先，需合并代理重取 OpenAPI，复验共享额度和交叉路径。

### 集成复验

将 3cd5d421e 合入 defae1147，唯一冲突 front/openapi.json。以隔离 workload 重取公开契约，仅 ShotReview 变化。临时重生成客户端忽略空行无差异，typecheck、ShootingPreparation 的 ESLint 及三个生产模块 pylint 10.00 通过。

集成树无 .env 的 backend 使用相同锁定环境执行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py::test_local_correction tests/agent_validation/test_plan_{multi_wait,wait}.py tests/agent_validation/test_plan_draft.py::test_selected_review tests/agent_execution/test_budget.py tests/architecture/test_execution_boundaries.py`，89 过。上述 --inspect --adopt --correct --retry 浏览器复验镜头 c5182425 通过，补漏重试从五次到十一次，采用后仍为十一次。共享预算全量回归和 MySQL 接管仍待阶段验证。
