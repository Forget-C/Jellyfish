# S02g.1 双线审查修复

以 7d5427701 为修复起点，保留 01～28 原记录。下列首败均由公共入口或架构用例复现，历史全量结论不追改。

- 第一次运行 assembly、recovery 有 3 败 18 过。同版输入不同、不可用声明及原版缺恢复能力均未拒绝。由操作定义比较同源模型和其余声明，装配检查非空键与一参或二参签名，恢复独立检查 resume，重试不借用恢复权限。修复后契约 138 过。
- delivery 首次 6 败 10 过。异步四种输出、增量和远端回执可误入输出校验或交付。一次异步返回在等待后校验，失败沿原收尾路径。增量流无最终结果，拒绝最终模型与交付或收尾绑定。回执含结果引用也不能直接交付。中间一次遗漏 Mapping 导入导致收集失败，补齐后契约 144 过。
- task_independence 首次 5 败 33 过，含四个间接分派漏报及装配签名导入。比较元组必须精确对应同一引用的标识与版本，调用结果也跟踪。新增检查只在 registry.py 识别单独导入的标准库 inspect.signature，整包、混合导入与其他反射成员均有拒绝用例，既有执行入口审批清单未变。中间扫描误报两处通用能力，改由定义公开增量属性。
- 补充执行器和 Replay 跨钩子说明、20 评论标题。统一意图编码，等待决定使用不可变具名记录。分离授权范围避免循环导入，明确反馈初始化、只读映射和 AST 访问类型。中间回调同名引起两项类型错误及 pylint 重定义，已修正。

在 backend 独立锁定环境运行以下复验。

- `.venv/bin/python -m pytest --noconftest -q tests/architecture tests/task_operations` 270 过，含 test_application_execution_boundaries。
- `.venv/bin/python -m tests.task_operations.replay all` 144 过。人工核对新增 9 个样本的独立断言与拒绝计数。
- `uvx --offline basedpyright app/core/contracts/task_operations tests/task_operations tests/architecture/test_{task_independence,generation_worker_boundaries}.py` 0 错误，536 条警告。覆盖审查头新增 45 个错误所在文件。警告未作为错误结论，也未修改检查配置。
- `.venv/bin/pylint app/core/contracts/task_operations` 10/10，git diff --check 通过。

全量同版回归由集成阶段另记。未接入实际运行路径或外部服务，未验证真实事务、竞争、远端下载或多分支联合运行。

## 705b7e482 复核后的第二轮修复

- 首次契约及 task_independence 复现 7 败、182 过。同步和异步各对照普通模型与可包装回执的根模型，均能复现提前校验或误交付。另复现无参动作装配、同步流返回异步迭代器和业务元组别名漏查。
- 在最终输出校验前原样返回远端回执，保留请求依据，不请求交付或清理。装配逐项绑定动作的单个引用参数，含可选动作。原双端差异样本用显式单参函数包装无可检查签名的 str，仍断言动作集合差异。流式调用核对迭代方式。追踪元组和后续别名，保留合法的精确版本查找。
- 人工补 6 个样本，replay all 共 150 过。相关 basedpyright 检查 task_operations 生产与测试目录及 test_task_independence.py，0 错误、495 条警告。公共包 pylint 10/10，git diff --check 通过。仍仅验证合成输入和公共契约。
- 架构及契约合跑首轮 1 败、276 过。通用流类型比较误报为业务分派，改为由调用方式选择预期迭代类型后核对结果。重跑 tests/architecture tests/task_operations 共 277 过，含已有执行入口检查。
