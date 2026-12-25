# 16: 故事角色分层关联

**What to build:** 在所属身份下单独确认阶段，区分隐含默认与阶段未明。（S04b 用户故事 17、18、19、20）

**Blocked by:** 14

**Status:** ready-for-agent

**验收边界**　从章节「故事理解」与项目「创作 → 故事资料」走真实浏览器、公开 API、隔离后端和 MySQL，交叉重读。对照规格路径 B。

- [x] 同一入口分别确认林渡身份和故事角色，只确认身份后不依赖阶段的操作仍能继续。
- [x] 无阶段需求时无需确认额外角色，已有青年和老年两个阶段而所指不明时不得落到默认角色。
- [x] 把「年轻的林工」关联到林渡名下的青年角色，或留在本章，保留原称、阶段限定与出处。
- [x] 他人名下同名角色不得错接，老年特征不扩展给青年，共用演员或图片不改变确认结果。

## Comments

- 29981e1ca 上所属身份正确的角色预览仍返回 422，界面也无法区分隐含默认和未定。372f53f20 在已关联身份下按本章角色选择键单独确认，保存章节后记录在 project_matches[].role_matches，不写项目。按所属身份复读已确认角色和版本，未匹配的阶段可单留本章。
- 同步 f08c9fc7f 后 Node 24 运行 `node front/tests/chapterProjectLink.browser.mjs`，Chrome 双入口，独立 TMPDIR、CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL，端口 35816、38816，MySQL jellyfish_check_s04b16_4b06379944 已回收。本票全为人工确认，无模型调用。
- 早班 9abcb7b2-acbe-420a-99a2-4fecc613b5d3 原先隐含默认，项目增加两阶段后显示未定。晚班 6f4b1266-a821-4b69-8672-f55407a40a92 「年轻的林工」先只保存本章青年及初遇范围，再手选林渡名下青年。保存前未写关联，医生名下同名角色及重复关联返回 422。青年和老年制作角色共用演员和同一张参考图后重开，关联仍为青年短发，未带入老年白须。项目资料重读未被改写。
- 同步 19 途中恢复回归曾在项目差异读取报 500，同步完成后 `pytest tests/agent_validation/test_chapter_project_boundary.py -q` 5 项全过。两处改动模块 Pylint 10，OpenAPI 合并后重新生成并核对仅 RoleChanges 说明变化，typecheck、lint:check 通过，存量 14 项。
