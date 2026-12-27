# 18: 单前场等待授权

**What to build:** 授权后场等待一个必要前场，离页后可按原依据启动一次，并可撤销。（S09a 用户故事 7、13、14、17、20）

**Blocked by:** 13, 17

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-05、A-06、I-05

- [ ] 只依赖一份未就绪前场分镜时列出前场、目标、所等条件和本次授权。仅勾选或查看不建立自动启动权。
- [ ] 明确授权后关闭页面，前场就绪时重新核对发起人、资格、依据、范围和剩余额度，重复通知至多启动一次。
- [ ] 分别验证撤销、前场失败及授权失效，均不擅自重试。原任务、等待原因和可选下一步可查。
- [ ] 可单独停止一场或撤销未启动的后续工作，已完成成果仍在。人工补齐后按当前有效决定继续。

## Comments

### S09a 单前场授权与离页复验

起点 bfb43099b 已含 13、17。a07366537 公共变更仅 TaskService 增加 waiting_plan_storyboard 待领阶段并在同一方案前场失败或取消时收束对应等待。cc82b086c 对 DirectionRequest 增加可选 wait_for_scene，例为 target=sdoor、storyboard=true、wait_for_scene=skey。省略沿用原路径。以指定前场正式镜头覆盖全部条目、无本场规则问题、没有跨出该场的共用镜作为就绪条件。仅草案成功不算正式采用。cd18128f0 合入 d25055d63，隔离 workload 取得 /openapi.json 与 pnpm --dir front run openapi:gen，合并后重取与集成对照仅 DirectionRequest 变化。无迁移。

- 18.1、18.2　浏览器首次缺少等待选择，补后曾因离页释放与接管重叠失败，按公开编辑权入口用原窗口凭据移交后通过。根目录 Node 24.22.1，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --wait，37118、38118，章 6439adb1、方案 987adc32、任务 6922f5df。选择第 1 场不建任务，明确授权第 2 场后可见撤销，外发未增。离开到空白页，另用公开 API 手写前场铁门合拢，重开、历史返回均有第 2 场待审分镜。分镜实收三次文本请求含铁门，不含第三场车门。未建画布，媒体请求无增量。三次本票浏览器目录已清理。
- 18.2 至 18.4　backend 无 .env，.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_wait.py -qs。首败 422 不识别 wait_for_scene。合成 SQLite 与回环受控 V2 实际 Worker、Deep Agents、Skill、工具和独立审查，撤销后仍为 cancelled，前场错误回包使等待失败，改变导演依据使授权失效。重新授权、手写补齐后读到左手攥紧铜钥匙，重复提交仅原回执，拒绝反向、同场、非分镜及串接等待。前场失败两次请求、后场成功三次，累计五次文本请求、两次工具，身份另一次。追加换稿用例首次确认后仍 queued，901443819 补确认同步后同入口一过，任务 e6cb934b。预览仍保留授权，确认换稿后失效，无新增外发。
- backend 下 .venv/bin/python -m pytest -q tests/test_task_{admission,dispatch,worker_access}.py tests/agent_validation/test_plan_{wait,carry}.py 共 53 过，3 跳过，换稿扩展另见上条。涉及生产 Python 的 pylint --persistent=n 评分 10.00，前端 typecheck 与涉及 TSX 的 eslint 通过。未跑全量，合并需复验共享队列。未验证 MySQL 同时唤醒、等待中的真实权限变动、自然超时、运行中单场取消与最后响应竞争、真实费用或模型语义。未观测用量未知。撤销与前场失败以公开 API 为准，视频正对照留阶段联验。
