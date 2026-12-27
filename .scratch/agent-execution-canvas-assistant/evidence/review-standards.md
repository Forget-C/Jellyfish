# Standards 审查

范围为 d0e0483cb 与 ed9a327ea 的合并基点至当前工作树，共 300 个变更文件，未跟踪文件为空。220 条提交标题符合提交规范。只读检查变更、架构与用例，未独立执行测试、构建、lint 或生成工具。以下为可定位的两项规范偏差。

## 1. 中等 · 画布服务直接改写已创建的 Task

- backend/app/services/generation_canvas/approved_generation.py:312–322、336 在受理后自行读取 Task，修改 input_snapshot，调用 freeze_text_task 重新指定操作根和进度。
- backend/app/services/generation_canvas/text_execution.py:12–15 重设 execution_policy 和 execution_progress。backend/app/services/task_service.py:325–327 已在任务创建时冻结过一次。即使仍在同一事务内，第二次写入使 TaskService 创建的依据与最终持久化值不同，审批层也承担了任务账本初始化职责。
- docs/development/architecture/task-execution.md:5 明确要求 TaskService 为唯一 Task 行写入口。建议画布审批只提供首版身份与版本关联信息，交由 TaskService 在创建时统一冻结。验证首版和后续版本归属相同、各自输入摘要正确。

## 2. 低 · 出队时审批修订检查的适用范围与文档不一致

- backend/app/services/generation_canvas/assistant_queue.py:75 无条件保存审批修订。backend/app/services/generation_canvas/assistant.py:636–641 将审批修订比较放在 command.context 的短路条件内。通过 set_approval（:409–419）切换审批模式后，无 context 的普通排队消息仍可进入受理分支。backend/app/schemas/canvas_assistant.py:154 允许省略 context，.scratch/agent-execution-canvas-assistant/evidence/s02e6_queue.py:37–44 中的 other 正是该输入。该用例只改变画布目标，未验证审批模式变化。
- docs/development/architecture/generation-canvas.md:146 声明授权修订变化时发布 queue.target_changed，未限定有 context。依据 docs/development/standards/development.md「接口与文档同步」第 2 条，应明确普通对话是否豁免。按现有文档可将审批修订比较移出 context 条件，并补切换审批模式后出队的用例。如普通对话刻意不受审批模式影响，应在文档注明例外并锁定行为。未据此推断存在越权编辑。
