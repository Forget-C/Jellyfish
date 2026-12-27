# 20: 前场变化与授权复核

**What to build:** 只重核真正用到变化依据的后场，保留无关成果，阻止过期或循环等待。（S09a 用户故事 12、13、16、17、20）

**Blocked by:** 18

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-06、A-08、I-05

- [ ] 分别改变前场未被使用的细节及实际使用的状态、参考、时机，只有相关后场重新核对。
- [ ] 所需依据不变保留原等待和有效成果。依据变化或不能确认时暂停受影响位置，旧授权不能启动新工作。
- [ ] 构造循环及无法解除的依赖，能定位相互等待的场次、说明原因并停止，无反复唤醒或占用执行资源。
- [ ] 取消、局部修正或补充说明后重读，独立场次不被批量撤下，用户可在当前有效条件下重新选择。

## Comments

### S09a 前场变化与授权复核

起点 5d617d754 已含 18、19。b6b892528 内部领取和派发调用给 verify_direction 传 task_id。只有原先读取过正式前场镜头的分镜在同一剧本版本跨修订重算原输入。首次就绪仍须整场完整。明确引用条目时只读涉及该条目的整镜，仅选前场时仍读整场。未改公共接口、迁移或前端生产代码。

- 20.1　受控 V2 首败为钥匙承接外发同场无关的“树梢摇动”。修后工具反馈包含左手钥匙与右手伤口，实收无树梢。修改树梢后后场仍可采用，改变伤口画面、拍法和时长各自使后场不可采用，分别还原后恢复。未覆盖真实媒体参考。
- 20.2　停止 Worker，提交后仅修改树梢再启动，首败为领取失败，修后通过。再次停止，提交后修改引用时长再启动，任务失败，实收保持十次（身份一次，三次分镜各三次）。原回执可查。
- 20.3　反向等待首次仅有通用提示。修后 422 定位第 1、2 场和循环原因，原单向等待未受影响，串接 409。依照场次顺序拒绝建立循环，未构造损坏的历史库。
- 20.4　独立第 4 场在前场局部修改后仍可采用。复用取消后重新授权、前场失败、同步换稿及重读。浏览器从等待、离页、手写前场到历史重看，再用公开接口修改前场时长，重开显示“分镜草案 · 依据已变化”，无采用按钮、无新增文本请求。未联验 26 智能局部修正。

无项目 .env，backend 下 uv sync --frozen --offline，Python 3.12.7，隔离 SQLite、临时存储、回环提供方、实际 Worker、Deep Agents、Skill、工具。执行 `.venv/bin/python -m pytest -q tests/test_task_{admission,dispatch,worker_access}.py tests/agent_validation/test_plan_{wait,multi_wait,carry}.py`，54 过 3 跳过。四个修改的生产 Python 模块 pylint --persistent=n 10.00。根目录 Node 24.22.1，pnpm 10.34.10 离线锁定安装，`CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --wait`，37118/38118，首轮章 c93ae73e，恢复整场首次就绪校验后复验章 21c32d60、方案 8eaf521e、任务 646d97cd。两次浏览器目录清理，端口释放，媒体请求无增量。未验 MySQL 并发、视频正向对照、真实语义与费用，未观测用量未知。共享全量回归由阶段统一执行。自动审批拒绝将更新的集成分支 77339c41e 合入本票，理由为可能引入未审查的大范围变更。待集成代理协调合并后复验。

### 集成复验

将 0ab5bbda2 合入 4b248300c。无接口变动。在集成树无 .env 的 backend 使用相同锁定环境执行 `python -m pytest -q tests/test_task_{admission,dispatch,worker_access}.py tests/agent_validation/test_plan_{wait,multi_wait,carry}.py tests/agent_validation/test_plan_draft.py::test_local_correction`，55 过、3 跳过。局部修正单独复验，不代表同场组合已验。四个生产模块 pylint --persistent=no 10.00/10。根目录同命令 --wait 通过，章 70a2b53f、方案 c4b23703、任务 1aff3d3e，修改前场时长后旧候选不可采用且无新增请求。浏览器临时目录已清理。共享任务派发与领取全量回归、隔离 MySQL 仍待阶段验证。
