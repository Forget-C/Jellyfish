---
title: 按剧情事实的含义区分事件作用、对象关系与人物认知
status: accepted
---

# 按剧情事实的含义区分事件作用、对象关系与人物认知

本决策已确认，待实施。

[原文分析旧契约](../../../backend/app/core/contracts/source_analysis.py)要求每个参与者给出一个角色，按姓名定位关系。S02c 第 32 票中，所有者角色仍指工程师，关系却指向林渡。重复填写给出了两个可能冲突的答案。同名人物和不同阶段的同一个人也无法靠姓名可靠区分。

按[事实的归属](../design/story-facts.md#事实的归属)划分判断。参与者在事件内独立引用，允许多种作用或只凭明确关联出现。所有权只由对象关系表达。角色展示可以读取关系，不能另判一次。事件与关系都可独立成立。原因和结果引用具体事件、状态或条件。认知、陈述可以指向同一判断内容，分别核对实际接收、相信与真假。

代价是需要保留各判断的范围及有效出处，不能靠比较重复字段保证正确。按 [ADR 0104](0104-fact-validation-and-adoption.md)核对语义风险。细化 [ADR 0054](0054-chapter-source-understanding.md)、[ADR 0056](0056-chapter-context-evidence.md) 和 [ADR 0068](0068-chapter-story-identity-analysis.md)，仍由全文身份阶段统一自动裁定身份。
