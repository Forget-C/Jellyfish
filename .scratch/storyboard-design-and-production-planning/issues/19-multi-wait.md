# 19: 多前场未就绪时局部暂停

**What to build:** 同时缺两份必要成果时仅暂停相关位置，齐备后由用户继续，独立场次照常处理。（S09a 用户故事 6、7、11、15、20）

**Blocked by:** 18

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-07、H-05

- [ ] 同一后场确实缺两份直接前场成果，逐项列明解除条件，只有依赖位置暂停，其他独立场次可继续。
- [ ] 先恢复一份再恢复全部，缺项准确变化。条件齐全后等待用户继续，不串接两个单前场授权变相自动运行。
- [ ] 二十场只批准部分工作，核对未选、已成、受阻和可继续各自范围，不因某场等待撤下同批可用分镜。
- [ ] 无可执行工作时释放执行资源，重开仍保留等待依据。继续只运行所选剩余部分，无视频请求。

## Comments

### S09a 实施与受控复验

从 af98efa0d（含 18）实施 A-07 与 H-05 的等待部分。复用公开方案、任务和浏览器入口，受控 V2 核对实收与重读。公共契约 b06cf5bdb 仅 PlanCarry.need 增加 board，原有值不变。例如 source=key、target=door、participant=pdoor、subject=钥匙、need=board、explanation 为空。首次保存返回 422，扩展后可保存重读。无迁移。无 .env 的 backend 下用 tests.simplification_baseline.workload(Replies(), provider_handler=observe) 客户端取得 /openapi.json，写完 front/openapi.json 后根目录 pnpm --dir front run openapi:gen，去除生成器新增末尾空行，JSON 深比较仅追加枚举。

- 19.1　首次缺两份仍返回 200 queued。修后明确钥匙、伤势两项，直接生成及单场等待均 409，重读任务列表不变。第 4 场仍可独立授权，实收不含开门内容。
- 19.2　首次齐备后实收缺正式镜头，修后第 3 场工具反馈包含“钥匙在左手”和“右手有伤口”。单份恢复只提示伤势，拒绝再授权单场自动等待。浏览器首次匹配完整地址超时，按路径匹配后复现按钮未禁用。修后重开缺项数量 2、1、0，无自动外发，手动授权后 3 次文本请求、历史可回读、媒体请求无增量。
- 19.3　二十场合成剧本，前两场手写，第 4 场先生成，第 3 场后继续，原任务仍成功，未选第 20 场不入实收。独立授权两次共 6 次文本请求、2 次工具，另有身份一次。二十场用公开 API 核对，浏览器用四场。未验整批一次授权或实际交付。
- 19.4　受阻时没有待领取任务，重开保留依据，手动只继续本场。未单独测进程空闲占用、MySQL 并发、真实语义或费用，未观测用量未知。视频正向对照留阶段联验。

复建用隔离 SQLite、临时存储、回环受控提供方及实际 Worker、Deep Agents、Skill、工具。backend 下 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_{multi_wait,carry,wait}.py -qs 三过。根目录 Node 24.22.1，空闲端口 37119/38119，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --multi 通过，章 869ad0c4、方案 97e0d5d0、任务 6c2a7589。浏览器三次目录已清理。pnpm --dir front run typecheck 与涉及组件 eslint 通过。

自动审批拒绝含集成同步的组合命令，按主会话指示仅提交本票。集成 041e55648 已含审查和结构建议，合并时须限定 require_boards 只用于普通生成，排除 body.shot_review 与 body.structure，重取 OpenAPI 并复验上述命令、审查和结构用例。未跑全量。

backend 下 uv run pylint app 10.00/10。最终单跑 test_plan_multi_wait.py 再过，任务 ef35cf3a、c116fba9。

### T19 集成复验

将 39c212993 合入 041e55648。保留结构建议与前场检查导入，保留审查、多前场各自端口。submit_direction 仅对普通分镜生成调用 require_boards，排除 shot_review 和 structure。以上述隔离 workload 重取 OpenAPI，替换 PlanCarry 后与原集成规范深比较相同，临时生成客户端忽略空行差异后相同。前端 typecheck 通过，plan_direction.py 的 pylint --persistent=n 为 10.00。

在集成树 backend 使用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{multi_wait,wait,carry,structure}.py tests/agent_validation/test_plan_draft.py::test_selected_review tests/agent_validation/test_plan_draft.py::test_missing_action_review`，6 过。浏览器 --multi 首次因工具能力提示同时匹配预览和隐藏控件失败，改为在「分镜范围预览」内查找。

相同 --multi 命令重跑通过，章 d5117467、方案 874b4a5a、任务 6a58e145。
