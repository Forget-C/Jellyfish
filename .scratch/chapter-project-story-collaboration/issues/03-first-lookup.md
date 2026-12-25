# 03: 首次分析查项目候选

**What to build:** 新章尚无身份时按需查项目，保留同名候选、空结果和排除决定。（S04b 用户故事 3、10、12、33、35）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从章节公开入口经隔离库、实际 Worker、Agent、Skill、只读工具和本地受控提供方，核对实收、反馈与重读。按需沿 S02a 受控 V2 复核。对照规格路径 A、B。对照新建稿首次分析及已关联章。

- [x] 在已有项目设定但尚无章号、章内身份和历史任务的新稿首次分析时，可按问题查询项目身份候选。
- [x] 核对初始实收仅含批准的章内材料、有效背景、必要决定和工具可用性，未整批附带图谱、大纲或其他章全文。
- [x] 检索两位林先生时保留两者及适用条件，空项目和有资料但无匹配分别说明，不以同名自动关联。
- [x] 已排除的匹配不能因换称谓自动采用。本章证据充分时可以不查项目，查证不创建项目记录。

## Comments

- 首稿实收见 [test_draft_candidates.py](../../../backend/tests/agent_validation/test_draft_candidates.py)。从 backend 以 JELLYFISH_TEST_MYSQL_URL 指向回环独占空库，执行 `python -m pytest -q tests/agent_validation/test_draft_candidates.py`。MySQL 8.0.39 临时库 jellyfish_check_s04b03_7f70f22868 通过 1 项，运行后已销毁。使用真实 API、Worker、身份初判 Skill、identity_clues 与受控回环提供方。
- 红灯分别为初始权限字段缺失和改称谓后身份排除缺失。复验首轮不含另章正文、摘要、两人姓名、人工区分理由和说话人。按原词查出学徒称林渡、病人称林宁，改称老林仍带身份级排除及同页明确区分。草稿只输出本章林先生，项目列表重读不变。另两次新稿分别不查项目、查询空项目，区别于有资料但无匹配。
- 既有 identity_clues 与 identity_inquiry 两组回归 24 项通过，人工决定投影调整后另复跑 test_project_clues 通过。修改的三个生产模块 Pylint 10/10。受控选择不证明真实自主判断。已关联章沿用与首次主动确认在 14、15、57 联验，03 没有建立项目关联。
