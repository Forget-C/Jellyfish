# 39: 按参与者指定具体参考

**What to build:** 在镜头上选图并保护真实引用，按优先级取用、解除或重选，不混用形象。（S09a 用户故事 34、91、92、100）

**Blocked by:** 06

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-01、F-08

- [ ] 同一位置逐层提供及撤回本次明确指定、具体位置指定、本场选图、适用视角默认或主图、可唯一辨认的已有形象参考，核对实际命中来源。
- [ ] 区分未选、明确不用、待核对、已失效和暂不可读。明确决定不被低层建议顶替，多解由人选，不混发或另调模型猜身份。
- [ ] 同人同图仍按参与位置保留动作、时段、来源、具体成员与用途，新选人物图默认固定，重开不随排序变化。
- [ ] 启用时核对主体、项目、原件和可用资格并保护真实使用。预览不虚报使用，解除或重选只影响对应位置。

## Comments

### S09a 方案人物参考，部分验证

06 已在起点 a1820fc56。公共提交 084adbaeb，业务 9c300a6e0。镜头 staging.players 按 participant_id 保存可省略的 reference，例 {"object_id":"script:lin","file_id":"文件编号","source":"shot","purpose":"体态"}。scene 表示从本场选图固定的原件。none 明确不用，review 待核对。文件位置增加 shot_id、participant_id。未提供时无新增字段，方案 JSON 无迁移。本树隔离 ASGI TestClient 读取 /openapi.json 后 pnpm --dir front run openapi:gen，消除无关空行及 ShotStaging 输入输出分型，schema 仅 FilePlanLocation、ShotPlayer、PlayerImage 变化。只读核对 S10a fa06f8c58 的 ShotParticipantReference 要求 card_id、file_id、purpose，方案无卡，实际接收绑定待联验。

- 39.1 部分。手动指定与本场图分别可固定，换本场图不追随。未验证本次临时指定、片段覆盖、视角默认图、主图或唯一形象线索的逐级命中。正式方案 SharedLook 仅有编号、对象、名称与说明，未以名称猜演员或绑定其他库，S05b 实际来源和后续编写待联验。
- 39.2 部分。未选、明确不用、待核对、缺失文件拒绝通过。未实测已存原件后来失效与临时不可读的区分、多形象消歧。未知来源不替换。无额外模型调用。
- 39.3 同镜同人同图分别保存体态与接表手势、出入、动作、参与者、主体。两张同名图片更换本场决定后，原图与明确不用仍不变。首败 422，两个参与者均拒绝 reference。浏览器首败缺指定按钮，文件名断言误用上传名，改读回执名。成功章 fa603c91、方案 ae0691e5、镜 9e47c9cd 修订 2，独立 GET、桌面和 375px 重开通过，任务、画布与媒体请求计数无增量。未验证真实演员套别或专门重排图片库。
- 39.4 初次错误主体返回 200，修后拒绝。复用项目、原件、资格校验。选图预览零位置，保存后文件详情按位置计数，解除一处后删除仍 409，全部解除位置清空。放弃预览首败漏报，修后同图多处与本场图合计三处可见。跨项目、隐藏依赖、并发删除未专项实测。新增文件位置查询按租户取含镜头的方案，批量性能待核。

无 .env 的票树，backend 执行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 执行 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py tests/agent_validation/test_shooting_dependencies.py tests/agent_validation/test_shooting_recovery.py::test_reference_and_suggestion 共 13 过 1 失败。最初沙箱拒绝回环端口且普通夹具未启用存储，使用受控 SQLite、隔离内存 PNG 存储。失败项 test_waiting_is_limited_to_one_direct_source 在 Node 18、24 均由原 shootingContinuityV1.mjs 夹具缺 plan.structured_script 导致 planBoards.ts:4 报错，未改无关代码。根目录 Node 24.22.1、pnpm 10.34.10，确认 37139、38139 空闲后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --images。Node 18 无法启动 Playwright，一次诊断脚本语法失败，成功后去掉诊断输出。pnpm --dir front run typecheck 通过，涉及 TSX 的 ESLint 仅 PlanShots.tsx 原三处 != null 报错。Vite 原有警告仍在。三次浏览器目录与临时进程已清理，保留票树与依赖。

未跑全仓或 MySQL，已请主会话协调共享文件保护回归。真实服务、语义和费用未验，未观测用量未知，阶段视频正向对照另验。自动审批拒绝同步集成分支，c3d6e8bdc 未成为本票祖先。请合并代理核对 shooting_plans、PlanShots、ShootingPreparation 与最新前端生成结果，重取 OpenAPI 并复验。

### 集成复验与本阶段待修项

将 e487076fe 合入 c3d6e8bdc，保留 T32 和 T39 端口及单一 projectId 属性。无 .env 的集成树以隔离 workload 重新 GET /openapi.json，替换 FilePlanLocation、ShotPlayer、PlayerImage 后与原集成规范深比较一致，临时生成客户端忽略空行无差异。typecheck 通过，五个生产 Python 模块 pylint --persistent=no 10.00/10。上述 --images 首次页面加载 15 秒超时，错峰重跑通过，章 dd74f68d、方案 bb55e061、镜 136f7501 修订 2。

在 backend 使用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{staging,still}.py tests/agent_validation/test_shooting_dependencies.py tests/agent_validation/test_shooting_recovery.py::test_reference_and_suggestion`，14 过 1 败。以下两项列为 S09a 本阶段待修，保留失败记录。

- test_waiting_is_limited_to_one_direct_source 的 front/tests/shootingContinuityV1.mjs 缺 plan.structured_script，无法执行 planBoards.ts 的前场判断。补齐夹具后重跑上述组合。
- 五份 TSX 的 ESLint 仅 PlanShots.tsx 第 65、132、237 行 eqeqeq 三处失败。修复时保留 null 和 undefined 的原有判断，重新运行 ESLint 与类型检查。

T32 同入口 --still 交叉复验通过，章 03653329、方案 e7afbcd0、镜 7a637955 修订 7。共享文件保护全量回归待阶段执行。
