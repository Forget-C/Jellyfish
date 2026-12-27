# S02e.4 双线审查修复

审查范围 3d074dc0d 到 0239504f4。修复提交 0bce4118f，独立公共契约 bacf6d094，互斥条件格式 1ebc9d609。沿用 D-03～07、X-03、X-06 和 V1-05 的已确认边界。原公开 API、合成项目、SQLite、实际 Worker 和本地受控提供方。测试只设置原始输入、收紧条件、故障和外部响应。以下补充 [52](52.md)、[67](67.md) 和 [79](79.md)，不改原始结果。

## 规格审查

1. 失败卡首败把“能否只补齐兄弟出镜关联？先不要修改。”按 revise 从 4e016040650d409a98c6d5b0d4c9f3a9 转到新任务 21ba5f13767247bba59374dbf5265439。现在两种卡共用冲突和问句检查。问句误判及 revise 夹带 regenerate 均留在原卡澄清，依据不变。随后明确局部修复或另行确认整份重做，两组各实收 6，生成累计分别为 4 和 2。
2. 关联修复草案再次出现站位矛盾，读取问题并提问。原卡解释首败 409。现在按当前任务和原操作根锁定、核对身份和作用域，原任务仍失败。总实收 9，其中 2 次失败卡解释单列，分镜含再次提问累计 7。原问题与说明均能重读，重复 feedback_id 不再发送。
3. 原任务仅余 1 秒，提供方 3 秒后返回 revise。首败原问题消失。现按已预留时段和余额收紧 20 秒外层期限，保留未确认状态与原问题，同号重放查回原回执，换号再问 409，共实收 5。
4. 分镜重试首败不认识指定任务字段，返回 422。整理重试首败 409。现只为原范围关联重试核对原终态任务唯一一笔未决调用的作用域、摘要及操作归属。授权绑定到已受理的子任务，保留原未决及占用。分镜首笔和重试均断连，实收及累计 2，错号、撤去授权重用同号、换号再试、只接受第二笔均 409。整理默认样本第一笔已占满剩余输出，授权本身不能增加余额，曾受理但未新增实收。另在发起前声明单次最大输出 4096，实收从 3 到 4，最后一次受控返回 HTTP 400。原任务结果不变，重放查回同一子任务。针对该子任务再次普通重试首败 200，现同操作另有未决会阻断。追加 1 与风险授权同时提交也拒绝。
5. [79](79.md)、[80](80.md) 的同版验收缺口继续保留。这里没有验收跨主体竞争、MySQL 接管、浏览器、全部多问题停滞或全量同版组合。真实语义、费用和未实报用量仍未知。

## 规范审查

- 所列任务行写点已由 TaskService 维护。包括失败卡请求和回执、待答预占及结算、两类卡的决定回执、对象组受理时绑定根任务、章节重试的快照和检查点。原业务仍负责判断可采用的内容。核对所列赋值和变更差异，未扩大清理既有交付结果写点。架构测试只覆盖原有检查范围。
- [章节划分架构](../../../docs/development/architecture/chapter-division.md) 写明按归属及共同提议传播失效，关联组共同跳过，独立组继续。
- 同一阶段统计共用 add_reported_usage。缺报首败 unavailable 为 0，现为 1。输入 10、输出明确 0、缓存 4 首败返回 10、0、空，修后实报和缓存均保留，缺报计数为 0。两类卡以 FeedbackRequest 同时传递并核实模型依据、能力与最终报文。准备任务用 preparation_key 统一判定受理、检查点与实际发送，分别保留三类对象额度。

## 兼容与复验

[任务执行架构](../../../docs/development/architecture/task-execution.md) 记录两处可选参数。工作台 StoryboardRetry 请求示例为 `{"request_id":"retry-2","basis_token":"当前重试依据的64位令牌","accept_duplicate_for_task_id":"原任务号"}`。章节整理重试在原 URL 加查询参数 `accept_duplicate_for_task_id=原任务号`。旧客户端省略时仍拒绝未决重试。未增加响应字段、界面按钮或数据库迁移。8000 已占用，未连接已有服务。用本树 FastAPI TestClient 不启动 lifespan，GET /openapi.json 写入 front/openapi.json，语义差异仅 StoryboardRetry 和整理重试路径。执行 pnpm --dir front run openapi:gen，移除无关文件尾空行，保留 generated/models/StoryboardRetry.ts 和 generated/services/StudioChaptersService.ts。pnpm --dir front run typecheck 通过，当前 Node 18 低于项目声明的 20。

在无 .env 的独立 backend 目录使用已安装依赖的 Python 3.12，PYTHON 取该解释器绝对路径。

```sh
test ! -e .env || exit 1
d=$(mktemp -d /private/tmp/jfe4rf.XXXXXX)
env -i PATH="$PATH" HOME="$d" TMPDIR="$d" PYTHONDONTWRITEBYTECODE=1 "$PYTHON" -m pytest --noconftest -qs \
 tests/agent_validation/test_shooting_organization_baseline.py tests/agent_validation/test_failure_card_retry.py \
 tests/agent_validation/test_confirmation_revision.py tests/agent_validation/test_confirmation_explanation.py \
 tests/agent_validation/test_confirmation_expansion.py tests/directing/test_storyboard_retry_basis.py \
 tests/agent_execution/test_dispatch.py tests/agent_execution/test_extension.py \
 -k 'not manual or authorized or unknown or extend or repeat'
```

架构 test_generation_worker_boundaries 和 test_execution_boundaries 共 44 通过。隔离 HOME、UV_OFFLINE=1、UV_PROJECT_ENVIRONMENT 指向已有环境，uv run --no-sync pylint app 首轮评分 10.00 仍报 R0916，简化后对 scene_storyboard.py 和最后调整的 task_service.py 分别重验均无告警。一次运行在动态导入时遇到正在变动的工作树，原卡修正 True 首败 500，修订稳定后单验通过。

上述组合 64 passed, 12 deselected in 251.36s。运行初段为 bacf6d094 的应用指纹 3a4db813f256，后段为 1ebc9d609 的 1ab427a0753f。两者之间仅变更互斥条件写法。此轮不能替代同一集成版本的最终验收。触发器故意中断交互落库产生的 IntegrityError 是故障样本，原提交重放无新增实收。
