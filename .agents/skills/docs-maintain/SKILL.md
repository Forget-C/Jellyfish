---
name: docs-maintain
description: Create and update long-lived project documentation and synchronize it with confirmed behavior or design. Use for product guides, developer docs, README updates, and documentation follow-up after implementation. Use docs-cleanup for document reorganization, duplication audits, or file deletion.
---

# 文档编写与维护

按[文档规范](../../../docs/development/standards/documentation.md)确定归属、内容边界、同步与验收要求。

## 范围与协作

- 仅评估或提方案时，在对话中给出依据、目标位置和建议。按用户或已选工作流的授权写入，保存方案不代表批准实施、提交或发布。
- 普通修订可直接替换过时表述。拆分文件、跨目录迁移、查重或删除整篇文档及附件时，转用 [docs-cleanup](../docs-cleanup/SKILL.md)，复用已有授权。
- 变更术语或重要决策时使用 [domain-modeling](../domain-modeling/SKILL.md) 并遵循项目领域布局。沿用既有术语无需建模。Agent 指令使用 [writing-for-agents](../writing-for-agents/SKILL.md)，技能本身由技能创建流程维护。

## 维护流程

1. 明确读者、用途和状态，查找现有权威来源。优先更新已有文档，仅为独立用途新建文件。
2. 对照代码、配置、测试或已确认决策核实关键表述。区分本地实现、验证和部署，标明未实施设计。发现规范冲突时先定位差异，避免把缺陷写成预期行为。
3. 补足操作前提、步骤、结果和限制，保留数据保护、历史契约、迁移与回退条件。只更新受影响的正文、索引和深链接。修复路径不扩大为配置或第三方工作流改造。
4. 按文档规范核对差异、内容依据、链接和锚点。辅助其他工作流时保留其验证要求。报告修改位置、验证结果、未解决问题及实际提交和发布状态。
