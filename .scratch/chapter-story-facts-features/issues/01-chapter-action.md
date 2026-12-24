# 01: 本章首个行动

**What to build:** 从「故事理解」取当前稿，按 S06c 实际所指提取一件事，采用后可回到原句。（S06d 用户故事 1、2、3、4、8、9、10、11、28）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　用真实浏览器从章节「故事理解」进入，经公开接口、隔离后端和数据库验证。沿用 S06b 原文与保存规则，联验用 S06c 实际产出。智能请求走实际 Worker 和本地受控提供方。专题对照 T01。

- [x] 在已有章节以当前正文、有效解释和实际 S06c 所指发起一次行动分析。用公开任务和章节重读核对行动、参与者、出处和本次采用范围，无图谱及大纲也可完成。
- [x] 从创意取用正文或直接输入内容时，沿用同一份未保存稿和已有编辑权。选择原句可见行动，选择行动能返回相应原句，不向正文写标注。
- [x] 只填标题仍可创建、保存和离开。缺少工具调用能力时说明不能发起的原因，普通查看、复制、保存、进入画布与独立试拍均不自动触发分析。
- [x] 缺少相应 S06c 实际产出时单列未进入，不能用预置身份把本票联验记为通过。

## Comments

### 本章首次行动的受控验收

- 运行 `front/tests/chapterStoryFacts.browser.mjs`，Chrome 经隔离服务、SQLite、实际 Worker 与受控提供方，分别从创意取用、直接输入、已有章编辑进入。每条路径按顺序发起分类、全文身份、指代、剧情事实，共 12 次分析。核对实收的分类、角色编号、原文提及与逐处指代均来自前序实际成果。T01 使用「林渡进门。」「他递出眼镜。」核对行动「递出」、递交者与物件、采用区间 [6,12)、选段过滤和跳回原句。保存重开后正文、事实和上游结果一致。工具回传关闭后给出原因，标题稿仍能创建。
- 运行 `front/tests/chapterEntry.browser.mjs` 和 `front/tests/generationCanvasRuntime.browser.mjs`，复制、编辑、保存、进入章节画布、新建独立画布及独立画布受控文本生成均未产生章节分析 POST。独立试拍只验证受控文本卡运行，不调用真实媒体。
- 运行 `backend/tests/agent_validation/test_chapter_story_facts.py`，在缺分类及缺身份时各拒绝一次并标为未进入分析。经公开任务实际获得上游后，核对本章有效解释送达与当前理解采用。第二次将同一出处误指向另一身份，任务失败，既有理解保持不变。该反例只覆盖已定位的错误所指，不能抵算错误所有权与自主补查。旧候选局部修改恢复时的参与者类型差异已修复，保留原有候选契约。
- 两类章节分析请求均沿用 `chapter_analysis` 并增加 `scope=story_facts`。S02d 联验需核对任务发起人对项目下指定章节或独立稿的阅读、分析与编辑权，按原始稿件与全文范围重验发送、恢复和终态采用，另核对正式创建或保存时的权限。实际撤权、MySQL 交错和真实模型不在本票通过范围。
- 同步 02 前回归 `test_{chapter_story_facts,reference_reading,chapter_relations,event_review,candidate_book,reference_use,story_integrity,story_delivery}.py` 共 70 项通过。同步 `77ff97422` 后复验 `test_{chapter_story_facts,chapter_relations,candidate_book}.py` 共 21 项通过，数量有重叠。8000 端口已被其他进程占用，经当前树 FastAPI TestClient 导出 OpenAPI 并执行 `pnpm --dir front run openapi:gen`，核对仅两个请求的分析范围变化。
