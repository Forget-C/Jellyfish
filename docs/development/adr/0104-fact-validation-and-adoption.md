---
title: 按独立事实核验风险和采用范围，模型请求可以合并
status: accepted
---

# 按独立事实核验风险和采用范围，模型请求可以合并

本决策已确认，待实施。

[第 80 票](../../../.scratch/chapter-canvas-source-understanding-shooting-plan/evidence/csu80-real.md)表明整份拒绝会损失大量工作。S02c 第 32 票又表明结构通过仍可能采用错误语义。把每项事实拆成一次提取和一次全面复核会反复发送相同上下文，复核也可能改错。

细化 [ADR 0089](0089-agent-result-validation.md)。联合提取后按风险深入作为优先对照，保留联合和分项基准。首次、分批、工具和恢复提交共用[结构、业务一致性和语义检查](../design/story-facts.md#核验与采用)。程序拦截可确定的矛盾，关键词仅提示。复核依据与反证，必要时重新核对尚未采用的相关自动候选。独立成果可保留，相互依赖的变更共同采用。受保护成果不能靠更换入口改写。

必须额外核对跨批次依据、遗漏及误拦，分别报告停止、完成、采用和质量。沿用 [ADR 0090](0090-chapter-analysis-dependencies.md)、[ADR 0099](0099-agent-progress-and-completion.md) 和 [ADR 0100](0100-agent-resume-and-retry.md)。正式依赖前须在拟用限额内证明自主闭环。[对照条件](../design/story-facts.md#验证与放行)不改变默认参数。
