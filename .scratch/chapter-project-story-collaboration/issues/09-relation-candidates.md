# 09: 按关系查候选

**What to build:** 查直接关系、共同邻居和有界路径，间接联系只作线索。（S04b 用户故事 10、11、32）

**Blocked by:** 03

**Status:** ready-for-agent

**验收边界**　从章节公开入口经隔离库、实际 Worker、Agent、Skill、只读工具和本地受控提供方，核对实收、反馈与重读。按需沿 S02a 受控 V2 复核。对照规格路径 B、C。

- [x] 已知同事及队伍时，从直接关系和共同邻居定位缺少姓名的候选，返回具体关系和可核对的理由。
- [x] 分别从两端查询同一联系，正反读法不重复计证，不推断未给定的性别、辈分或称谓。
- [x] 有多条间接路径和环路时仅在合法范围内返回线索，未自动建立两端的直接关系。
- [x] 未确认、端点失效、受限或有阻断冲突的关系不参与正式遍历，其他合法路径仍可使用。

## Comments

- [公开草稿分析用例](../../../backend/tests/agent_validation/test_relation_clues.py)在 backend 使用 JELLYFISH_TEST_MYSQL_URL 指向独占回环空库，执行 `python -m pytest -q tests/agent_validation/test_relation_clues.py`。红灯为工具不接受关系问题，未收到 results。修后 jellyfish_check_s04b09_126e3a752a 通过。同步 14 后含阻断冲突的用例再次通过。临时库已回收。
- 实际 Worker、身份初判 Skill、identity_clues 和本地受控提供方共三轮。先从江涛与白队查到起止候选，再按实收编号查询。两位同事均有联名信和队员册，正反向两条两步路径的四个关系编号相同且读取方向相反。未确认捷径写入被拒，失效队员、争议捷径未进入实收，未见起点被拒，正式联系重读不变。间接联系仅作线索，受控结果不证明真实自主判读或措辞质量。
- 图协议受限中间节点及续查对照在 jellyfish_check_s04b09_a900453e5f 经 tests.isolated_mysql migrate 至 f14156a3b76e 后执行 test_relation_paths_mysql::test_ties_limits_and_authority 与 test_common_neighbors_mysql::test_authorized_pairs_and_continuation，两项通过，库已回收。两处生产 Python 模块 Pylint 10/10。同期查询留给 10。
