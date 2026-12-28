# S02f.1 审查修复

起点 acb13ae70ba2b564373b3f9feed2454d80fa7b72。独立工作树 /private/tmp/s02f1-tfix，已核实导入本树 backend/app。沿用公共装配、图执行和提交入口，真实 LangGraph 与共享规则只接收合成数据。

## 规格 1 至 8 的首败及复验

在本树 backend 执行。表中每行参数追加到 check_tests 后。对应测试均先观察失败，修复后由同版集合覆盖。

```sh
p=/Users/extreme/Projects/github.com/jellyfish/backend/.venv/bin/python
t=tests/standard_workflows
check_tests() { "$p" -m pytest --noconftest -q --tb=short "$@"; }
```

| 规格 | 首败参数 | 首败关键输出与修复后核对 |
|---|---|---|
| 1 | $t/test_cross_carrier.py -k refresh | 多收「重送」。动作前核最新操作，分叉先核实，乙 unknown 保留，甲可交付。 |
| 2 | $t/test_replay.py -k initial | 第四个事件收到了下游步骤。重复写仅收一次，已核实任务只关联。并行重入期间无回执就不返回结果。 |
| 3 | $t/test_replay.py -k accepted_task | 初次执行 goal_met=True。初次和恢复均保留必要前提。test_joins.py 另核已有任务可读，补稿完成用 completed，无需补稿由业务显式标明非必要。 |
| 4 | $t/test_mixed_script.py -k supplement | 去除预填后交付为空。资源不足仍交付本轮首段和首段覆盖。 |
| 4 | $t/test_mixed_script.py -k revised | 改稿交付为空。宿主提供原成果后只保留重新核实的尾段，排除变化及关联范围。test_revision.py 核对撤权后无重核的旧成果不交付。 |
| 5 | $t/test_origin.py -k undeclared | 原为 goal_met。未声明方向拒绝且零接收。test_assembly.py、test_origin.py 正例从装配声明固定目标，交接携带下游。 |
| 6 | $t/test_tool_followup.py -k actual | 工具及推理已核仍为 received。同载体有效核实沿用到最终 goal_met，未核工具仍阻止推理。 |
| 7 | $t/test_requirements.py | choices 为空及 todos[0] 越界。两个消费者共用待办，过期答复不放行，生效答复只选可用来源。 |
| 7 | $t/test_requirements.py -k generated | 已选来源失效后仍接收两步。自动问题使用稳定来源及选项集合，逆序不变，选中来源失效后零接收。 |
| 8 | $t/test_assembly.py -k join | DID NOT RAISE ValueError。固定汇合环装配失败，正常汇合与条件修正仍可执行。 |

## 规范及同版验证

- 规范 2 已在 Result 说明实际交付字段、独立范围及缺少 outcome 的情形。
- 规范 3 使用内部 _Execution 汇集执行信息，查回和恢复意图另传。
- 规范 4 由 Dependency.blocks 同时约束准入与交付。
- 规范 5 固定来源、用途及步骤归入 materials，专业委派归入 consultation，宿主提交和接续留在 carriers。沿用原入口验证。
- `check_tests "$t" tests/architecture tests/agent_execution` 同版通过 866，流程 349、架构 80、共享规则 437，失败及跳过 0。流程模块 `"$p" -m pylint --persistent=no app/standard_workflows` 为 10/10。git diff --check 通过。
- 规范 1 与规格 9 由集成主会话在修复后同版核实完整默认回归和全应用 Pylint。本树未执行这两项，不以定向结果代替。未验证真实业务、持久恢复竞争、模型、部署或 Harness。保留历史证据与票据状态。

## 第二轮复核

起点 3d605b9913b6e83691da58ed03778332915b9543，独立工作树 /private/tmp/s02f1-tfix2。沿用上述 backend 命令。

- 规格 4，`check_tests $t/test_cross_carrier.py -k without_prior` 首败返回空集。乙 unknown 阻止重送时，当前资格范围内甲由本轮业务反馈核实并交付，无需预填。资格范围外的原成果仍要求宿主另核，test_revision.py 撤权对照通过。
- 规格 7，`check_tests $t/test_requirements.py -k lost_choice` 两例首败均误接收首尾两段。原选择整组失效时不得转低优先级或降级，两个消费者零接收。没有有效选择时仍可按原规则降级。另用 `check_tests $t/test_requirements.py -k explicit_choice` 复现首组为空时误拦已明确选定的下一组有效来源，修复后两段均接收。
- 修复后 `check_tests $t` 353 过，`"$p" -m pylint --persistent=no app/standard_workflows` 10/10，git diff --check 通过。本轮完整默认回归及全应用检查仍由集成主会话核验。
