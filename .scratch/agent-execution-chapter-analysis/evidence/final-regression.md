# S02e.3 最终回归归档

**末版未重跑全部 3225 项。** 修复版全量有一项失败，末版增量已覆盖该失败。合并未受影响的既有通过记录，3225 个收集节点均有通过记录。受控 MySQL 联验单独计数。

## 按版本核对

| 提交 | 范围 | 结果 |
| --- | --- | --- |
| `8849208d7` | 首轮全量，分组复跑去重 | 常规 3025/3033，集成 191/192，共 3216/3225 |
| `75ce6f406` | 审查修复后全量 | 3224/3225，1 失败，0 跳过 |
| `8fd968385` | 末版受影响范围 | 154/154，按标记排除 5 个此前通过的集成节点 |
| `8fd968385` | 隔离 MySQL M-01 至 M-06 | 64/64，另验同级任务 1/1，无跳过 |

初轮回环权限及专库要求修正后，剩余失败为六项改稿上下文、两项身份补查复用标识和一项划分回复缺结束标记。见[夹具修复](mysql-regression.md)与[审查记录](review.md)。这九项在第二轮均通过。

第二轮常规 a、b、c 和常规 MySQL 分别通过 1123、775、1061、73 项。通用集成、场次和退役专库分别通过 172、11、9 项。唯一失败为 `tests/architecture/test_execution_boundaries.py::test_application_execution_boundaries`，单跑复现。删除模型结束确认调用后仍留有 `source_agent.py decide invoke` 许可，`10c4de4ab` 已移除。

末版在 backend 运行下列增量，覆盖执行边界、章节任务、上下文成本及合法 JSON 被截断的常规回归。受控截断样本另见[第二轮复审](review.md)，不计入 MySQL 组。

```sh
uv run pytest -q -ra -m 'not integration' tests/architecture/test_execution_boundaries.py tests/test_chapter_one_shot_tasks.py tests/test_chapter_context_cost.py
uv run pylint app
```

两轮修复版 Pylint 均为 10.00/10。`75ce6f406` 使用 Node 22.21.1，前端类型检查通过。OpenAPI 解析结果一致，共 297 条路径。生成客户端 1027 个文件同名，其中 869 个仅末尾换行数不同。前端与契约结果限于该轮，初轮 Node 18 低于声明要求。

## MySQL 同版联验

沿用[第 59 票](59.md)的节点映射。审查后 `75ce6f406` 首跑 36/64，28 项因首交直接达标而未到预期后续断点。`a00875954` 在三个测试文件明确阶段提交 `final=False`，保留断言和生产行为。随后同级任务夹具改为先冻结依据再初始化进展。

截断修复后在 `8fd968385` 从空库重新执行 63 个 pytest 节点、独立浏览器保存重放和另计的同级任务检查，未复用前轮通过数。65 份 API 日志与 62 份单列 Worker 标识的日志均核对完整提交号和生产指纹 `b8648e00`（前八位）。库 20、39、62 使用受控 Worker 入口。

- 修正额度竞争两种顺序各实收三次、工具两次、修正一次，未获准方无采用。重新领取未重发已收答复。
- 乱序返回时次章未知调用阻止整体完成。正式保存响应丢失后按原请求查回，历史仅从 2 增至 3。
- 额外同级任务实收两次，正式章与回执一致。三项同级调用分别为 reserved、received、unknown，整体保持 verification_pending。

## 复跑边界

全量按项目收集清单逐组执行 `uv run pytest -q -ra @清单文件`。常规收集不含 tests/agent_validation。MySQL 使用独立空库，迁移和种子由 tests.isolated_mysql 初始化，场次和退役使用专库，退役副本与应用库隔离。受控专项按[第 59 票](59.md)逐节点运行，另执行 `python -m tests.agent_validation.first_chapter_browser --mysql`。

使用临时目录、回环服务、隔离 MySQL 8.0.39 和测试替身，全量另用临时 MinIO。未接入业务库、真实模型或媒体服务。报告确认本轮容器已移除。结果不覆盖真实多账号、物理跨设备、生产吞吐、真实语义质量或费用。保留[第 60 票](60.md)的历史失败和未验证项。
