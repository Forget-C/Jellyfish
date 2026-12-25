# 18: 本章差异核对

**What to build:** 比对已有值、章内发现、正反依据与影响，一致项收起，不降低已有精度。（S04b 用户故事 9、37、39、40、48、56）

**Blocked by:** 14

**Status:** ready-for-agent

**验收边界**　从章节「故事理解」走真实浏览器、公开 API、隔离后端和 MySQL，按正式保存及重开结果核对。对照规格路径 D。以已有项目身份和正式资料对照。

- [x] 在本章改变称谓或属性，只有实质变化时出现数量和差异入口，已一致项收起但可以查阅。
- [x] 复用公共差异核对，逐项显示原值、本章发现、理由、条件、正反出处及实际影响。
- [x] 区分新增、补充、修正、关联、追加出处和冲突。笼统的「亲属」不覆盖有据的兄弟关系。
- [x] 相关有效分析或人工修改才更新差异，需要语义判断时等待主动发起。查看或普通保存新增模型请求为零。

## Comments

- 从 64b0f3b3b 的 14 票关联起步。先复现项目核对接口 404、增加属性后差异仍为空、受控事实分析后没有亲属对照。ba454ebf7 新增只读 `GET /api/v1/studio/chapters/{chapter_id}/project-differences`，按所属项目和读权，从最新正式记录、有效章内身份及关联目标重建差异。打开核对时重新读取。公共 TextComparison 和 StoryReviewItems 展示原值、章内发现、条件、正反依据及采用影响。该票不提交项目修改，草稿试算、具体采用及其他关系建议分别归 21、22、26。
- Node 24 运行 `node front/tests/chapterProjectDifferences.browser.mjs`，Chrome、隔离后端和 MySQL jellyfish_check_s04b18_c2b8661264，临时目录独立，端口 35818、38818。公开接口建立两份章稿并正式关联，章节「故事理解」同名收起、异名一条补充。改职业、出身、辨识说明后新增两项、修正一项。只改标题后结果不变。项目明确否定司机后重开可核对冲突及反证。夜班称谓的条件相同时收为追加出处候选，不增加实质变化数。查看和普通保存未见分析任务请求或受控提供方实收。
- `pytest -q tests/agent_validation/test_chapter_project_boundary.py tests/agent_validation/test_chapter_project_differences.py` 六项通过，含恢复后需重新关联。后一项在同步后独立 MySQL jellyfish_check_s04b18_79a4211dbd 运行实际 Worker、Skill、受控提供方，经公开 API 分析「林渡和江涛是亲属。」并正式关联，项目已有的兄弟关系和依据重读未变。此为受控判断，未运行真实模型。前端 typecheck 和 lint:check（14 项存量，新增零）通过，改动后端模块 Pylint 10。01512ec7b 同步 06、09 后核对本树 app.openapi() 与 front/openapi.json 一致。无迁移。
