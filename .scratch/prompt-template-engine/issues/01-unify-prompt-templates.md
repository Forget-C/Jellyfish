# 01: 评估统一 Prompt 模板引擎与渲染入口

**What to build:** 梳理文本 Agent、聊天、分镜和资产图片的提示词构建方式，评估统一模板引擎的收益、迁移成本与适用边界。先明确统一渲染接口是否足够，再决定是否统一底层引擎。

**Blocked by:** None

**Status:** needs-triage

- [ ] 对照 [LangChain 模板](../../../backend/app/chains/agents/base.py)、[章节原文分析](../../../backend/app/services/chapters/analysis.py)、[聊天 Harness](../../../backend/app/services/chat/harness.py) 和[资产图片渲染](../../../backend/app/services/generation/prompts/renderers.py)，区分模板、参数、直接组装的消息和调用前的动态调整。
- [ ] 评估如何保留消息角色、顺序、变量默认值、转义、已有模板版本与回退行为，以及如何验证迁移前后的实际模型输入一致性。
- [ ] 明确适用入口、保留直接组装的场景与分批迁移建议。用脱敏样例说明取舍，单独确认后再实施。

## Comments

由 Agent 开发观测 Q48 引出。独立待办，不阻塞观测接入。观测不得要求现有业务先改用统一模板引擎。
