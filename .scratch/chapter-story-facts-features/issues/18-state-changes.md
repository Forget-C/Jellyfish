# 18: 状态观察与变化

**What to build:** 区分曾见、开始、持续、结束和否定，保留佩戴或设备状态变化的证据。（S06d 用户故事 51、52、78、79）

**Blocked by:** 17

**Status:** ready-for-agent

**验收边界**　用真实浏览器从章节「故事理解」经公开接口验证采用、查看与重读。用 S06c 实际产出，智能操作接隔离库、实际 Worker 和本地受控提供方。难以穷举的边界用 S02a 无模型 V1 复用 S06a 契约补验。专题对照 T10、T11。

- [x] 初见正在戴眼镜只证明观察时状态。明确摘下可追溯此前佩戴，不臆造开始时间。查询有据的开始、持续、变化、结束和否定分别返回依据。
- [x] 未再提及不能直接判断持续或结束。不同阶段或时点的状态不互相覆盖，无法确定共同有效期时指出限制。
- [x] 从设备正常、花屏、黑屏到破碎的原文，按具体时间重读各个状态及其变化。分别保留左手持钥匙及后来右手开门，不自动填补中间动作。

## Comments

### 状态观察与变化受控验证

- 在 e7e31d615 上实施，沿用 01 的任务和保存权限边界。运行 `node front/tests/chapterStates.browser.mjs`，Chrome 经已有章节的故事理解、公开接口、隔离 SQLite、实际 Worker、本地受控提供方完成内容分类、全文身份、逐处指代和剧情事实，保存重读一致。
- 故事 51、52。初见戴着、摘下、明确未戴、重新戴上、仍戴着分别记录，点摘下返回原词，空档不补状态。故事 78、79。重开按八点至十一点分别选中正文查看正常、花屏、黑屏和破碎，左手持钥匙与随后右手开门之间未增加换手。改稿前移同步定位状态引文。
- T10、T11 的时点、结束和重建对照复用 S06a 的六种变化。后端 `tests/agent_validation/test_{chapter_story_facts,story_periods,handover_periods,story_events,event_review,event_relations}.py` 40 项通过，含跨分类状态出处、未知变化和捏造时间拒绝，原成果保留。类型检查通过，Pylint 10.00/10。
- 变化类型和内容由受控提供方给定，仅验证结构、引用、采用和重读，未验证真实模型的语义判断。此处不推算多项关系的共同有效期。
- 合入 13 的 c10595097 后重跑 chapterStates、chapterDeliveries 两项 Chrome 场景通过。重开后按林渡筛选仅显示其七条状态，不混入显示屏记录。后端 `test_{chapter_story_facts,story_periods,handover_periods,multiple_actions,story_events,chapter_relations,reference_use}.py` 共 60 项通过，类型检查通过，Pylint 10.00/10。
