# 02: 独立关系双向查询

**What to build:** 无须补造事件即可保存「林渡拥有铜表」，按人或物重开查到同一关系及证据。（S06d 用户故事 32、33、39、46、82）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　复用 S04a 共用定义、S06a 无模型契约及受控公开任务，先用已核实的合成身份验证关系与章节重读。真实浏览器经隔离后端、数据库与实际 Worker 联验时，须以 S06c 实际产出核对。专题对照 T12。

- [x] 在仅写「林渡拥有铜表」的合成章中，不增加交接事件或所有者角色。以章节实际对象为两端，保留关系含义、适用范围和原文依据。
- [x] 从人看物和从物看人得到同一项判断，更换读法和重复提交不重复写入。对照同名不同人和来源失效，不能按名称猜选。
- [x] 经任务、章节当前理解和正式保存重开查回两端、方向、限制和出处。改换句式仍可直接读取，不能靠重读时从特征文本猜回关系。

## Comments

- V1 在 `backend` 运行 `python -m pytest -q tests/agent_validation/test_{chapter_relations,independent_relations,reference_use}.py tests/test_chapter_history_api.py`，57 项通过。合成身份核对「铜表归林渡所有」、同名错配、指代缺证、身份替换、撤回分类、正文变化。T12 以任职、组织隶属、位置和组成等共用定义对照。
- 在 `front` 运行 `CANVAS_TEST_PYTHON=$PWD/../backend/.venv/bin/python node tests/chapterRelations.browser.mjs`。已有章节「林渡拥有铜表。」经浏览器、隔离 SQLite、实际 Worker 和本地受控提供方完成分类、全文身份、逐处指代及两次剧情事实任务。使用任务实际产生的两项身份和两处提及，原文无需代词注解。单次提交正反两种读法、再次提交、章节重读与正式保存后重开均只有一条关系，无事件。两端查询均能选回原文，范围与限制一致。
- 此处验收独立记录和查询。所有权仍标为待语义复核，结构成立不能排除误判。仅递交的反例保持待核对。改换句式、失效来源与同名反例为 V1，未计作浏览器逐项复验。
