# 05: 辨认身份与条件称谓

**What to build:** 按经历、特征和称谓条件展开候选，支持没有直接姓名的查找。（S04b 用户故事 10、11、12、20）

**Blocked by:** 03

**Status:** ready-for-agent

**验收边界**　从章节公开入口经隔离库、实际 Worker、Agent、Skill、只读工具和本地受控提供方，核对实收、反馈与重读。按需沿 S02a 受控 V2 复核。对照规格路径 B。

- [x] 用同称谓不同说话人、时期和场合查两位林先生，展开候选能读到辨识说明、相关称谓条件与实际依据。
- [x] 以「值夜班的人」替代姓名，依经历和稳定特征逐步放宽检索，未同名不构成排除依据。
- [x] 同一人青年、老年的特征有适用范围，手杖只支持有据的阶段，不自动推广到全部时期。
- [x] 两个候选都合理时保留多解和后续查证线索，模型未见的资料不作为已知理由，原人工决定保留。

## Comments

- 受控用例见 [test_candidate_context.py](../../../backend/tests/agent_validation/test_candidate_context.py)。从 backend 以 JELLYFISH_TEST_MYSQL_URL 指向回环独占空库，执行 `python -m pytest -q tests/agent_validation/test_candidate_context.py`。两次红灯分别未收到关键词、候选展开结果。最终在 jellyfish_check_s04b05_b3bab517e5 通过，已回收。使用公开草稿分析入口、实际 Worker、身份初判 Skill、identity_clues 和本地受控提供方。
- 三轮实收，未提高额度。首轮无候选。按「值夜班的人」无姓名命中，用「值夜班」「左眉疤」均命中两人，「林先生」分别对应学徒青年巡线、病人老年查房。展开仅用实收编号，辨识说明附项目决定来源，手杖仅在林渡老年角色，未经授权的词和无效编号均未返回资料。项目重读不变，疑问保留待核对场合。人工决定沿用 03 对照。
- 既有 test_identity_clues 和 test_draft_candidates 共 8 项通过。identity_clues.py Pylint 10/10。受控查证仅证明材料可达、限定未丢和未自动写入，不能证明真实模型自主查证或理由质量。
