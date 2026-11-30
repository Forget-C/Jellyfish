# 数据模型

## 当前主链路

- 场次分镜沿 `Project → Chapter → Sequence → GenerationCanvas` 定位画布。画布记录保存修订，运行记录追踪执行节点及结果。自由画布使用独立身份。

| 共享对象 | 职责与边界 |
| --- | --- |
| Task / TaskInput / TaskOutput | 通用执行状态、固定输入及输出关联 |
| FileItem / FileUsage | 文件身份与业务引用保护 |
| ExperimentSession / ExperimentMessage | 实验室会话及用户可见历史 |

章节概览和划分预览仍读取固定制作记录，包括 `DirectingRevision`、`Take`、`ActiveCut` 和 `CutTakeReference`。详见[场次固定记录与文件保护](../architecture/directing-fixed-records.md)。

字段与关系以 `backend/app/models`、`backend/app/core/contracts` 为准。参见[场次架构](../architecture/directing-foundation.md)、[任务执行](../architecture/task-execution.md)和[生成画布](../architecture/generation-canvas.md)。
