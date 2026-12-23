# 15: 改回原值与影响提示

**What to build:** 按直接使用关系提示影响，改回时只消除对应差异，保留其他编辑及已采用的剧本、方案和画布。（S06b 用户故事 29、60、61、62、63、64、88、90）

**Blocked by:** 14

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。用给定的有效判断及已采用资料验证影响，不要求新分析或下游实施。

- [x] 正文改变只提示实际直接使用方可能受影响的范围。标题仅在参与判断时生效，单改解释不重建原文定位。缺失依据只限制确实依赖它的操作。
- [x] 本轮改完正文再改回，其他依据未变的差异提示消除，标题、解释、人工决定等独立修改保留。手工输入某份历史正文不切回旧决定。
- [x] 正文沿用编辑器撤销。最近一次重要理解调整在本次编辑内可撤销，不能覆盖后续手改。刷新仅恢复当前草稿，不恢复跨会话撤销步骤。
- [ ] 编辑、保存、恢复不自动重析，下一次获准的整章更新按全文重读规则处理。已有正式剧本、方案与画布沿用当时的依据，不随章节更新或回滚。

## Comments

- 基线 52965a3da，快进至 949ddecb6。先在公开保存和真实 Chrome 预演复现相邻句改变导致独立特征被标记、重复姓名及线索被误判。独立提及、特征和线索按所在句核对，同句仍不唯一时不指定位置。保留 14 的指代依据、关联顺序及分类语境检查。
- Node 24 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterRevisionImpact.browser.mjs`。16115/17115、隔离 SQLite、真实 Worker 和本地受控提供方建立合成判断。从项目章节入口改雨停事件，医生特征不变，保存提示已有 1 张画布。原生撤销消除差异，标题独立保存且判断不变。批量分类能撤销，后续手改受保护。删掉正文再输入原值，确认解释和手改仍在，刷新后恢复草稿但没有撤销步骤。页面未发起分析任务。公开 PATCH 单改解释后逐项比对事件、特征与分类的起止位置及摘录，均未变化。
- backend 执行 `.venv/bin/python -m pytest -q -rs tests/test_chapter_one_shot_tasks.py tests/test_chapter_history_api.py tests/test_chapter_explanations_api.py tests/agent_validation/test_source_revision.py`，118 通过，2 项因未配置隔离 MySQL 跳过。覆盖 test_source_bridge_rechecks_only_changed_support、test_unrelated_event_and_feature_survive_local_edit、手输历史原文不回滚决定、仅限制依赖身份的演员选择、独立方案及回滚后画布不变。revision.py 的 pylint 10/10。
- 尚未独立验证正式剧本跨恢复保留及下一次授权整章更新的全文输入，末项保留未勾选。
