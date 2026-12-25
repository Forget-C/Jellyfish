# 07: 物件交接与权属

**What to build:** 跨章核对递交、接收、持有、保管与拥有，缺少权属依据时留白。（S04b 用户故事 27、68）

**Blocked by:** 06

**Status:** ready-for-agent

**验收边界**　从章节公开入口经隔离库、实际 Worker、Agent、Skill、只读工具和本地受控提供方，核对实收、反馈与重读。按需沿 S02a 受控 V2 复核。对照规格路径 C。对照剧情事实 T01、T19。

- [x] 以林渡递交工程师的眼镜、阿旧接住为例，从另一章查清递交人、接收人、物件和持有变化。
- [x] 查询所有者时能返回工程师及其独立依据，不把递交人、持有人或认为自己知道物主的人记成所有者。
- [x] 仅写委托保管时能核对委托与保管双方，所有权留白。递出未接住时不虚构持有转移。
- [x] 故意提供错误权属候选，核实可保留独立交接事实并指出权属疑点，未向图谱写入错误联系。

## Comments

- 实施 5879781fe。沿用 06 的 identity_clues，以章内获准的物件原词、project=true、chapter_indices 和 item_evidence=true 查指定正式版本。行动的 transfer、outcome 与独立关系 owns、keeps、holds 分开返回，保留原句、章内身份、时段与限定，不从认知推断物主。首轮工具回包缺少 results，增加物件查证后通过。增加委托对照时只见保管关系，缺少委托方，补入正式事件后通过。
- 在 backend 将 JELLYFISH_TEST_MYSQL_URL 指向独占空库，执行 python -m pytest -q tests/agent_validation/test_saved_items.py。末次 jellyfish_check_s04b07_6f0c8ab338 已回收。公开入口、实际 Worker、身份初判 Skill 和受控提供方重建三章。46 字原稿故意报林渡拥有，独立复核判为转交并撤下错误候选。新稿实收保留林渡向阿旧转移持有、工程师独立拥有和位置 8 原句。委托章返回工程师委托和林渡保管，无 owns。未接住章保留结果原句，无 transfer。限一项提示仍有剩余，混入 event 拒绝。历史重读与空图谱不变。
- 沿 S06f 32 两次新建隔离 MySQL 库，Node 24 执行 node front/tests/chapterSingle.browser.mjs --handoff --items，第二轮追加 --review。端口 36007、39007。完整章 f0812d2a-6a04-47e3-88ab-67218b35c47e 和受限章 f28fb5da-d7be-4058-9cd3-7615e586258e 各经 Chrome 创建、两次人工确认与正式保存后重开，均从第二章「谁接住了眼镜？」的故事理解运行全文身份。初始实收无工程师，受控工具首次带回第 3 条正式记录中的交接、阿旧接住原句和独立拥有，仅两项。受限章仍有该独立拥有，未补澄清、听闻或项目关系。两个测试库均已回收。完整章在收束分页实现前执行，受限章在其后通过。
- 以上验证受控工具选择和正式取用，不证明真实自主判断，未提高预算。困难样本 0/4、46 字全文上限八次仅调用五次仍缺两处核实及历史未通过状态均保留。Pylint 两模块 10/10，Vite 既有 CSS 嵌套及动态导入告警。
- test_unlinked_chapters、test_fact_use、test_identity_clues 共 18 项回归通过。上述验证均在同步 18 前执行。
