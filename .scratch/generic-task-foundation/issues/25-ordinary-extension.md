# 25: 普通操作扩展与授权边界

**What to build:** 接入者可以只增加业务声明与必要装配就使用一项新的普通能力，登记本身不会为用户或助手增加操作权限。（S02g.1 用户故事 49、51、55、56）

**Blocked by:** 14, 18

**Status:** ready-for-agent

**验收边界**　在 14 的两端声明和 18 的受限能力基础上，在 V1 样本集合中演示扩展，辅以改动范围检查。

**规格对照**　G-03、G-04

- [x] 先核对原集合，再加入一个仅使用已有资源、未在原集合中出现的普通操作。按同一公共入口查找并调用，接收方获得预期输入且返回可核实结果。
- [x] 扩展前后原有操作的版本、结果、拒绝原因及可用动作保持相容。公共核心不识别示例名称，也无需新增业务分派表。
- [x] 检查扩展示例的改动范围，任务模型、TaskService、Worker、通用查询和任务中心均不需要增加该业务的分支。
- [x] 登记不额外开放 HTTP、MCP、助手工具、审批、重试或任意写入权限。执行器仅见已获准资料与反馈能力，无需无关协议。

## Comments

- G-03、G-04 四项已核对。基于 2a4fdb723 的 test_assembly.py 原集合，双端先拒绝 count_lines@1（未追加声明时扩展断言亦以 unknown_operation 首败），仅追加同一普通声明后，Worker 单参数执行器只收到一次两行文本并返回 2。前后 sample@1、@2 的两端结果、query、拒绝 cancel 和拒绝 @3 原因一致。
- 新定义无额外资源、反馈或动作。以 ef8f1fe5f 对照本票差异仅本记录与 backend/tests/task_operations/test_assembly.py。git grep -lE 'count_lines|task_operations' -- backend/app front/src 无命中。任务模型、服务、Worker、查询、任务中心无新分支，HTTP、MCP、助手、审批、重试及写权限无新增入口。仅核实声明和代码范围，真实运行及并行业务分支集成仍待验。
- backend 下 pytest -q tests/task_operations tests/architecture/test_execution_boundaries.py::test_application_execution_boundaries 初验 97 通过，同步 ef8f1fe5f 后 104 通过。单选 pytest -q tests/task_operations/test_assembly.py -k extension。
