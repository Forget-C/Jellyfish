# 28: 集中取舍与配套采用

**What to build:** 独立项分别处理，配套修改共同确认，区分采纳、继续修正、拒绝和暂缓。（S09a 用户故事 19、56、57、63、66、68、69）

**Blocked by:** 16, 25, 26

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　D-05、D-06、D-08

- [x] 先处理可独立成立的部分，把跨镜共同问题合并展示一次，能查到各受影响位置、候选差异和仍未解决内容。
- [x] 分别和批量选择独立修改，必须配套的动作、状态与声音共同采用或保留，不形成半套结果。
- [x] 区分采用眼前候选、继续智能修正、重新执行、拒绝和暂缓。确认遗漏对象不自动触发后续请求。
- [x] 手改后旧答复不得覆盖现值。重开可查拒绝及暂缓原因，未改变依据时已否决建议不反复出现。

## Comments

### S09a 28 集中取舍

- 起点 60a47cfe1 已有 16 的对象确认、25 的结构建议及 26 的局部修正。ff8b68b4d 扩展 ShotReview，可选 package 指定同场配套的 shot_id 和 focus（含自己），restart 不携带已有尝试。PlanSave.corrections 例如 `{"task_ids":["声音任务","动作任务"],"action":"defer","reason":"等声音核对"}`。普通单镜原路径保留。沿用本人方向任务、方案修订和 design_data，无迁移。645d92597 加入设计进度，758f243ac 同步 27、33，保留 retry 另行授权。backend 下无 .env 的 tests.simplification_baseline.workload(iter([])) 启动本树隔离 API，client.get('/openapi.json') 完整写入 front/openapi.json 后在根目录 pnpm --dir front run openapi:gen。剔除无关末尾空行，对 85c01f383 仅上述两模型和 CorrectionPart、CorrectionChoice 变化。f25ee4782 修复采用回读、同依据重复建议，5af9d2697 同步 34，无接口变化。
- 28.2　公开任务首次提交 package 返回 422。修后真实 Worker、Deep Agents、局部修正 Skill、工具和受控提供方按三镜合成章查阅并复审。第一镜门响与第二镜关紧分别授权，原单镜和半组提交均 409，完整组一次采用后重读两个字段及第三镜，重放首次 409，加入整批回执复核后通过。配套位置重复、缺位、越界，批量编号重复、空列表与空白原因均 422。独立首尾两镜批量采用后保留手写风声。
- 28.3　首次 restart 返回 422。修后继续修正包含前次候选与冲突，重新执行不带前两次尝试。采用、暂缓和拒绝均仅存取答复。对象核对复用 16 同版证据，结构决定见 25，未把多个独立样本计成一次组合。仅按用户显式声明同场同问题同位置集合配套，动作收尾与其状态描述写入 picture，声音写入 sound，不推断未声明的语义依赖。
- 28.4　首轮暂缓 422，修后独立任务结果可查原因。重复建议换任务拒绝时，旧暂缓回执仍为 defer，修后相同依据、候选及本人均按拒绝处理。手改第三镜风声后，旧答复及仅改修订的答复均 409，重读未覆盖。受控 8 次修正各 3 请求，加上身份 1 次，共实收 25 次，无答复引发的新请求。
- 复建　无项目 .env，backend 用 uv sync --frozen --offline，Python 3.12.7，独立 SQLite 和临时存储，回环提供方。沙箱首次拒绝绑定回环，获准后运行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py -k "correction or selected_review"`，合入 27 后 3 过 7 未选，追加重复暂缓反例后单跑 test_paired_corrections 通过。3 份生产模块 pylint --persistent=no 10.00。根目录 pnpm --dir front install --offline --frozen-lockfile，Node 25.9.0、pnpm 10.34.10。pnpm --dir front run typecheck 与 4 份 TSX eslint 通过。
- 28.1、28.2、28.3、28.4　根目录 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --inspect --adopt --correct --choices --retry`，37128、38128。初次 Vite 因生成客户端刷新，重试缺取舍原因。新增入口后曾因 choose 重名编译失败，修后采用 PUT 200 但普通编辑回读误判。按任务逐项复核后，章 760b5975、方案 7c70b87c 通过。最终补跨镜复验，章 8beeac50、方案 416b9ba7，镜 2bc95ca8 和 f1fc9a7d。先暂缓单镜补声，重开可查原因，采用后仅增加汽笛渐弱。另以公开保存添加第二镜，分别授权相同问题的动作状态补充，未齐提示、问题只显示一次，选一项不可采用。共同拒绝后重开保留原因和两镜原稿，无采用入口。方向请求 5 到 11，暂缓和采用无新增，两镜各增 3 次至 17，拒绝无新增，媒体请求无增量。浏览器夹具的动作也返回汽笛渐弱，仅验证配套交互，跨镜动作与声音的正确字段组合见 V2。浏览器用例通过展开详情查看配套位置，未验折叠控件本身。
- 六处本票临时浏览器目录与日志清理，端口释放。全量回归、全量 pylint、MySQL 并发和视频正向对照留阶段统一核对。未验真实语义、费用，未观测用量未知。
