---
title: 剧情揭示要求约束呈现，制作者决定参考图片
status: accepted
---

# 剧情揭示要求约束呈现，制作者决定参考图片

本决策已确认，待实施。它调整 [ADR 0050](0050-storyboard-chapter-understanding.md) 和 [ADR 0055](0055-chapter-reference-resolution.md) 中揭示边界对选图的约束。黑衣人的真实身份尚未揭晓时，制作者仍可能需要林渡的完整定妆照来保持身型和服装一致。即使使用背面照，标志性的道具或声音也可能让观众提前认出他。

制作者可以选用完成本次制作所需的参考资料。取消[分镜执行输入](../../../backend/app/services/chapters/storyboard_context.py)中仅凭身份命中揭示保护就清空资源、图片和形象资料的做法。自动选图可以建议适合背影镜头的角度，但不能仅因剧情揭示要求拒绝或更换制作者的选择。

按 [ADR 0079](0079-professional-shooting-design.md) 在专业设计、分镜与实际成果核对中检查具体表达。预检展示拟提交的参考图片及顺序，文件、归属、模型能力和引用歧义仍按实际要求处理。发出哪张图与成片是否符合揭示要求需要分别核对。详见[剧情揭示与参考图片](../design/chapter-agent-workflow.md#剧情揭示与参考图片)。
