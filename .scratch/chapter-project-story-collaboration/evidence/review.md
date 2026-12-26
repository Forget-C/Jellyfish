# S04b 审查修复与同版回归

[首验](61.md)保留 c761605c8 的受控结果及历史失败。两次审查范围为 c6c03dfda 至 d1d1a6f83。修复版业务代码固定在 bba922b82，后续 cfdbff6b0 和 fdcbb6e79 只修改验收脚本。下列编号按各自审查顺序排列，短名称对应文末专项实测。

## Standards 规范审查

1. **高，旧窗口仍可删章。** 463b38c68 仅向持有编辑权的窗口提供删除入口，提交前重查。delete3 用两个窗口分别在打开预览前、预览后接管，旧窗口均不能继续删除。
2. **中，删除失败丢失事实选择。** 463b38c68、bba922b82 先重读依据，令牌相同才恢复选择。delete3 断网恢复后保留两项。追加双客户端测试（库尾 fd7e8af85d）在另一端改标题，旧令牌返回 409，标题与依据仍在，重开无选中项。确认单项后新令牌提交成功，全程没有自动重发。
3. **中，删章与新建身份确认缺少摘要及逐项入口。** 463b38c68 复用 StoryReviewItems。delete3 在 390 像素宽度检查键盘操作、焦点回位和取消，create3 核对窄屏明细与焦点，group 核对分组及依赖。
4. **中，大纲路由重复组织检索。** 956e9b7d8 由共享服务处理章序、标题和摘要检索，限定可读章节后再分页。outline、poutline 均通过。
5. **低，公开类型散落在业务代码。** 956e9b7d8 将批次、来源和更新模型移入 backend/app/schemas/studio 下的 chapter_batches.py、chapter_sources.py 和 chapter_updates.py。修复版 FastAPI 导出 285 条路径、1,004,090 字节，与提交的 OpenAPI 逐字节一致。974 个生成文件名称相同，忽略生成器额外末尾 LF 后内容一致，基线亦存在该换行差异。

**可维护性，疑似重复权限判断。** 956e9b7d8 统一校验入口，分别指定章节和项目资料权限。决定建议仍只需读章并有资料更新权。publication、group 通过，章节历史与身份变更 API 测试共 40/40。

## Spec 规格审查

1. **P1，普通改稿可直接撤回最后支持。** bba922b82 在正式保存事务中核实预览令牌和选择，可取消、留待复核或转为独立设定。缺预览由 200 变为 409，错误选择返回 409，编辑副本不写章史。rev1、settings、restore、undo、termrace、sourceRace、publication、create3 通过。
2. **P2，保存并更新遗漏本次编辑新增的称谓。** bba922b82 从编辑稿试算，再按保存后的版本及核对时的建议令牌提交。alias1 覆盖只在草稿中的「林师傅」，normal 与 conflict 验证成功和独立冲突都不重复写章史。此入口仍限票 29 可独立采用的关联身份称谓，其他提议通过各分项入口办理。
3. **P2，连续丢失提交及回查响应后无法再核实。** bba922b82 本机稿保留原请求号、顺序与选择，未核实前禁止重发。offline1 验证断网重载再查未找到。追加库尾 bda1d33c5e 的实测由独立客户端确认 applied=true 和章史 3，再用 window.stop 中止接收提交与首次查询响应。刷新后按原号核实生效，共 1 次 POST、2 次同号 GET，无重复写入。
4. **P1，角色变化误归身份并漏查批次依据。** 880181561、112dbe338 按实际目标记录变动，依据指纹从所属项目身份读取角色。link2 验证两章均指向正确角色及其所属人物，修复前第二章误指人物。
5. **P1，只选身份也覆盖未选角色。** 880181561、112dbe338 按原角色编号合并所选目标，章内问题使用角色编号。role3、only1、mixed1 分别验证只选身份、只选角色、混选，保存后重读关联和未选角色适用范围。

## 回归结果和未通过项

- 首验前端 147/149。8f902ce9c、bba922b82 登记 10 个入口与 5 个辅助模块，补齐章序等英文文案，期间再发现「确认保存章节」漏译并修复。修后独立运行 test:unit 149/149，typecheck 通过，lint:check 存量 14、新增 0。按[布局矩阵](60.md)复验 review、counter、batch 分别 40/40，唯一组合与首轮一致，库尾分别 eedecdcf84、77ef040b5f、3488121ba6。触控为模拟。
- 后端 Pylint 10/10。8a23f145e 的 2698 项中，bba922b82 重跑 672 项，初次 669 过，分库复验后 671 过。其余 2026 项复用旧结果，分段合计 2696/2698，未在同版单次跑通。下列两项在固定基线 c6c03dfda 也失败。
  - test_chapter_canvas_mysql.py 的 test_late_organization_rechecks_each_member[replace] 原任务和新任务编号不符，空库单跑还出现调用两次而预期三次。首验随后 divide 曾卡住，拆分后九项通过。
  - test_database_baseline_business.py 的 test_saved_asset_reference_delete_race[mysql] 实际 404，预期 409。
- test_identity_correction_checks_each_round 两项组合执行实收 0，隔离跑 test_task_dispatch.py 为 21/21。基线 admission 与 dispatch 连跑 27 过、3 失败，亦有相同现象。组合稳定性仍未证实。
- 迁移沿用 8a23f145e 隔离库结果，修复未改持久模型与迁移。f14156a3b76e 经 a64b19000001、a64b22000001 至 a64b30000001，升级、降级、复升通过。alembic check 两版均退出 255，72 项既有默认值差异相同，此检查未通过。
- 真实 Chrome、公开 API、实际 Worker、独立临时 MySQL 和本地受控提供方可验证流程。真实模型质量与成本（G121）、真实媒体、多账号实地协作、物理触控和 S07 联验仍无结论。未操作业务库。

## 修后浏览器首轮及补验

bba922b82 首轮 42/47。表内保留首轮失败。五组补验后均有通过记录，未在 fdcbb6e79 一次性重跑 47 组。

- 37 在业务操作前 page.goto 7000 毫秒超时，同提交原入口、原超时换库重跑通过，库尾 1f8be87f28。
- 46 直接 PATCH 缺最后支持预览返回 409。cfdbff6b0 先核实预览影响且没有写入，再选择待复核后改派，原入口通过，库尾 f8c5d015f3。
- 01、04、05 旧断言未允许 source-preview 路径。fdcbb6e79 明确检查两次同章预览再正式保存，并确认无最后支持损失，三个原入口分别通过。

|复跑|命令|库尾|结果|
|---|---|---|---|
|01|`node front/tests/chapterSingle.browser.mjs --handoff --third`|7167eb3ec1|失败|
|02|`node front/tests/chapterProjectLink.browser.mjs`|0a28c1127d|通过|
|03|`node front/tests/chapterRecommendations.browser.mjs`|b5875d3f4f|通过|
|04|`node front/tests/chapterSingle.browser.mjs --handoff --items --source`|e5c5968301|失败|
|05|`node front/tests/chapterSingle.browser.mjs --handoff --items --source --review`|957606d32c|失败|
|06|`node front/tests/chapterSingle.browser.mjs --group --receipts --publication`|08e905ec4f|通过|
|07|`node front/tests/chapterGroups.browser.mjs --undo`|3a31eec73a|通过|
|08|`node front/tests/chapterEmploymentPeriods.browser.mjs --withdrawal`|3032ce65a2|通过|
|09|`node front/tests/chapterSingle.browser.mjs --relations --counter --resolve --delete`|fb100cd716|通过|
|10|`node front/tests/chapterSingle.browser.mjs --identity-outline`|b205b37b64|通过|
|11|`node front/tests/chapterRecommendations.browser.mjs --journey-batch`|4f4b20696a|通过|
|12|`node front/tests/chapterDecisionRace.browser.mjs`|8ca4b0ebfc|通过|
|13|`node front/tests/chapterGroups.browser.mjs --source-race`|a3164fce60|通过|
|14|`node front/tests/chapterEmploymentPeriods.browser.mjs --source-race`|91239e3e4d|通过|
|15|`node front/tests/chapterSuggestionDraft.browser.mjs --source-race`|b6740d5ba9|通过|
|16|`node front/tests/chapterSingle.browser.mjs --group --replay`|b05c95869c|通过|
|17|`node front/tests/chapterRecommendations.browser.mjs --batch --replay`|3802f0dce1|通过|
|18|`node front/tests/chapterCollaborationAccess.browser.mjs`|ce67dcced9|通过|
|19|`node front/tests/chapterRecommendations.browser.mjs --batch --restricted-batch`|46209ed06b|通过|
|20|`node front/tests/chapterRecommendations.browser.mjs --batch --recheck`|f59dada2bf|通过|
|21|`node front/tests/chapterRecommendations.browser.mjs --batch --takeover-batch`|7ece96503d|通过|
|22|`node front/tests/chapterRecommendations.browser.mjs --batch --race`|d80a3de4d8|通过|
|23|`node front/tests/chapterRecommendations.browser.mjs --batch --last-slot`|d18b4c5770|通过|
|24|`node front/tests/chapterSingle.browser.mjs --project-outline`|0b318dcd40|通过|
|25|`node front/tests/chapterProjectDecisions.browser.mjs`|3cc4471d50|通过|
|26|`node front/tests/chapterGroups.browser.mjs --append`|f32a0f40c6|通过|
|27|`node front/tests/chapterSingle.browser.mjs --relations --large`|d98e0853a1|通过|
|28|`node front/tests/chapterRecommendations.browser.mjs --batch --shared-limit`|ca8ad9ff13|通过|
|29|`node front/tests/chapterRecommendations.browser.mjs --batch --outage`|0b49c0b4a6|通过|
|30|`node front/tests/chapterRecommendations.browser.mjs --batch --one-limit`|ea07ef5587|通过|
|31|`node front/tests/chapterRecommendations.browser.mjs --batch --pause-batch`|d6599ef14a|通过|
|32|`node front/tests/chapterRecommendations.browser.mjs --batch --retry-batch`|6c3ffc9a9a|通过|
|33|`node front/tests/chapterGroups.browser.mjs --restore`|b7021048df|通过|
|34|`node front/tests/chapterLateAnalysis.browser.mjs --restore`|2c0e645441|通过|
|35|`node front/tests/chapterProjectDifferences.browser.mjs`|af9349da36|通过|
|36|`node front/tests/chapterProjectDecisions.browser.mjs --adopt`|b645105070|通过|
|37|`node front/tests/chapterCreateIdentity.browser.mjs`|24426a105b|失败|
|38|`node front/tests/chapterRoleSuggestions.browser.mjs`|a05624fb3a|通过|
|39|`node front/tests/chapterGroups.browser.mjs --repeat`|9f3c9a7ebc|通过|
|40|`node front/tests/chapterSuggestionDraft.browser.mjs --conflict`|37d0a29369|通过|
|41|`node front/tests/chapterRecommendations.browser.mjs --batch --publish-batch`|129be2530c|通过|
|42|`node front/tests/chapterProjectLink.browser.mjs --impact`|8f7ce5a0a7|通过|
|43|`node front/tests/chapterRecommendations.browser.mjs --scope`|c67ec9601a|通过|
|44|`node front/tests/chapterGroups.browser.mjs --correct`|f008999f9d|通过|
|45|`node front/tests/chapterGroups.browser.mjs --delete`|6a57a21b59|通过|
|46|`node front/tests/chapterSingle.browser.mjs --relations --correct`|89add5f0c7|失败|
|47|`node front/tests/chapterGroups.browser.mjs --revision`|e798e39393|通过|

## 修复期间专项实测

以下为逐步修复时的通过记录。依次列出简称、front/tests/chapter 开头且以 .browser.mjs 结尾的脚本中段、参数和临时库。

- rev1 Groups --revision jellyfish_check_s04bfix_07f2d1a6bb
- settings Groups --revision --settings jellyfish_check_s04bfix_269da36805
- delete3 Groups --delete jellyfish_check_s04bfix_0671c21f49
- restore Groups --restore jellyfish_check_s04bfix_cf0bc7297d
- undo Groups --undo jellyfish_check_s04bfix_13d995670b
- sourceRace Groups --source-race jellyfish_check_s04bfix_c33be2e369
- termrace EmploymentPeriods --withdrawal --source-race jellyfish_check_s04bfix_ea03e2ca58
- create3 CreateIdentity jellyfish_check_s04bfix_5f877c7179
- group Single --group --receipts jellyfish_check_s04bfix_75570f890d
- publication Single --group --receipts --publication jellyfish_check_s04bfix_3b4823f984
- outline Single --identity-outline jellyfish_check_s04bfix_d2145d07e1
- poutline Single --project-outline jellyfish_check_s04bfix_dfcee61b16
- link2 ProjectLink --impact jellyfish_check_s04bfix_d96148c253
- role3 Recommendations --batch --publish-batch --change-role jellyfish_check_s04bfix_82d2e519a6
- only1 Recommendations --batch --publish-batch --role-only jellyfish_check_s04bfix_7acc3242ae
- mixed1 Recommendations --batch --publish-batch --mixed-roles jellyfish_check_s04bfix_e880e622b0
- alias1 SuggestionDraft --new-alias jellyfish_check_s04bfix_5752cc8b9c
- offline1 SuggestionDraft --offline jellyfish_check_s04bfix_586e2c43b3
- normal SuggestionDraft jellyfish_check_s04bfix_653df1feaf
- conflict SuggestionDraft --conflict jellyfish_check_s04bfix_ffa9a4470c
