# S02g.1 无模型复验（H-01）

在 backend 用项目开发环境运行。samples.txt 每行依次为预期成功断言次数、预期捕获拒绝次数和可直接选择的样本身份。身份由组名、函数及参数标识组成，组名对应 test_<组名>.py。与当前提交一起保存，按函数中的合成初态、参数表和逐项断言复查。变更样本时人工核对基准，禁止按当次运行自动更新。

```sh
cat tests/task_operations/samples.txt
python -m tests.task_operations.replay 'feedback::test_failure_boundary_keeps_only_accepted_fragments[output-invalid_output]'
python -m tests.task_operations.replay remote ordinary remote
python -m tests.task_operations.replay ordinary remote
python -m tests.task_operations.replay all
```

按 SAMPLE 顺序查看每次调用。L 后是断言行号，左侧给出核对条件，右侧展开同一次调用实值。拒绝行列出要求和捕获异常。对照接收列表核对实收内容、次数及没有发生的动作，忽略对象地址、集合显示顺序。参数编号从零开始，精确变化见对应 parametrize 行。普通 pytest 仅作回归，专用命令以退出码 0 且所选每次证据完整为准。无选择、未知身份、收集差异、中断、跳过、断言失败或证据次数不符均不能签收。计数用于发现缺项，行为由各样本断言核对。

| 组及初态 | 改变条件和观察边界 |
|---|---|
| ordinary，measure@1 星光 | 函数、方法或可调用对象均只收到一次文本。缺字段时执行、提交、交付全空 |
| capabilities，measure@1 同步单返 | 分别改变异步、增量、资源、远端动作或声明。缺查询不转为提交 |
| versions，format@1 小写、@2 大写 | 选择版本或改变旧记录。错键错版不执行，旧结果可读不代表可执行 |
| assembly，sample@1、@2 双端 | 逐项改变声明或追加 count_lines@1。核对角色、只读、拒绝原因及未开放动作 |
| submission，measure@2 受信上下文 | 改变请求、身份或嵌套字段。只交业务正文，拒绝时动作列表为空 |
| snapshot，extract@1 草稿 r7 | 改变原请求、解析参数、文件或等待决定。核对冻结输入及未进入执行的反例 |
| recovery，edit@1 已受理 | 改变依据、授权或改用 @2。只返回回执或计划，执行器被调用即失败 |
| feedback，copy@1 当前轮次 | 改变绑定、资格、动作、输出及等待依据。失权只保留先前接收项。failure_boundary 中 input 零执行，reported、exception、output 已执行且仅保留正文，无错误交付 |
| remote，sample@1 原请求 original | 改变回执、支持动作或权限。unknown 仅允许核对原请求，无查询能力则零动作，不重提 |
| targets，render、analyze、simplify @1 | 改变目标和后续编辑，分查候选、采用、完成及原结果。错目标不接收反馈 |
| delivery，copy@1 草稿 | 改变首次转换、批准或资格。异步一次返回等待校验，增量不可绑定最终交付，远端回执不交付。核对候选、后继和清理次数，普通返回不请求转换 |

未启动应用、真实 Worker、业务数据库、对象存储、模型或远端服务。给定的受理、授权、任务转换和等待事实不能证明真实锁、事务、恢复、远端去重、业务写回或 HTTP、MCP、助手入口授权。并行业务合入后同版重验。
