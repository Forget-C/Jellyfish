# 场次固定记录与文件保护

场次固定记录保存在 `directing_revisions`、`directing_takes` 及关联表中。章节概览、划分预览、通用任务历史和已受理任务交付继续使用这些数据。公开接口的退役范围见 [ADR 0025](../adr/0025-retire-legacy-production-plan-api.md)。分镜编辑与运行见[生成画布架构](generation-canvas.md)。

## 当前读取与交付

| 调用方 | 使用方式 |
| --- | --- |
| 章节概览 | `WorkspaceService.chapter_overview` 读取设计、计划和 Take 的摘要，按确认剪辑记录校验当前采用指针。 |
| 划分预览与保存 | `DivisionService` 核对固定修订、任务和跨场次版本或素材依赖，使用记录身份与修订校验预览依据。 |
| 通用任务历史 | `task_sources` 使用固定修订定位拍摄和视觉验证任务所属的项目、章节与场次。 |
| Worker 与媒体交付 | `directing_unit` 任务发送供应商请求前复核实际连续性，依据失效时以 `continuity_changed` 结束。已发送的请求继续使用固定输入，成功后在任务结算事务内登记候选 Take。此前已受理的 `directing_image` 任务登记视觉参考文件及其使用关系。 |

## 存储与保护

- `directing_revisions` 按类型保存设计、计划、提示词、审稿、剪辑与反馈正文。单元身份由计划修订与单元 ID 共同确定。提示词绑定计划修订与单元，固定设计的专业字段见[六部门专业输出契约](../reference/six-department-contracts.md)。
- `directing_takes` 固定提示词、计划、单元、TaskOutput 及文件。任务身份与输出序号共同标识交付，重复消费沿用已登记的 Take。审片注释和剪辑采用分别记录。
- `directing_active_cuts` 指向明确确认的剪辑。`directing_cut_take_references` 记录采用的实际素材，`directing_revision_dependencies` 记录版本依赖。实际连续性证据保留来源 Take、采用区间、帧时间和文件身份。
- `DirectingStore` 校验项目、场次和修订归属。草稿更新比较预期版本，已确认正文通过派生草稿修改。正文、依赖索引和文件使用关系在同一修改事务中维护。文件删除按实际业务使用关系校验，见[任务执行架构](task-execution.md#文件与业务交付)。
