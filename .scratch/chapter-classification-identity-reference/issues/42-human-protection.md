# 42: 反证处理与确认复用

**What to build:** 新反证不覆盖人工决定，更新后只核对新增、实质变化及冲突，重用有效确认。（S06c 用户故事 27、64、73、75、84、86、87、93、94、95）

**Blocked by:** 20, 38, 41

**Status:** ready-for-agent

**验收边界**　从 S06b 的项目章节入口走真实浏览器、公开接口和隔离后端与数据库。智能操作使用合成原稿、实际 Worker 与本地受控提供方，核对实际请求及结果。复用 S03 的核对交互，操作范围和采用权限由章节业务判定。对已确认的林渡加入独立反证和一处可靠新提及，比较更新前后。

- [x] 分别保护姓名、类型、称谓条件、依据、一次指向和排除决定。确认一项不冻结整个身份，独立且唯一成立的新提及仍可自动关联并标明来源。
- [x] 遇到相反证据时展示具体正反出处、适用条件、影响范围与可取舍项。原有人工决定不被覆盖，相关自动修正停止。
- [x] 作者可保留、纠正、补充解释、重新开放或暂缓。仅保留原值不消除尚未解释的实质冲突，依赖冲突的判断暂停使用。
- [x] 对照无实质变化、可靠平移、新增、实质变化和冲突。仅需重看后面三类，仍有效的确认继续沿用，独立判断不因局部反证丢失。

## Comments

- 从 a526a5254 建树，核对 20、38、41，后同步 30、32 和 45 至 f0df11333。沿用章节人工调整预览、选择与确认提交流程。自动身份可分项保护姓名、类型、称谓及条件、依据，已存身份按原名和唯一出处匹配。字段冲突保留人工值和本次候选，新的独立提及继续采用。人工身份和逐处决定仍走原有手改路径。
- 公开预览第一次在「灯亮。」前插后失去林渡确认，改为按原出处可靠平移并核对实际选择内容；同名改值不沿用。浏览器先缺少姓名选择，后发现选择器同时命中提示与按钮，改为按角色定位。补查反证下游引用时本应保留 1 条却采用 2 条，新合入的第 30 票读取也仍给出「可用」。修正后，自动采用和按需读取都暂停该处及直接依赖，独立支持组保留。保留原值和暂缓仍暂停，重新开放继续核对，纠正仅排除此处候选，纠正与补充解释均须填写理由。一次处理一项反证，不能自动确定其他候选。
- 合成材料、独立 SQLite，无 backend/.env，清空环境仅传基本路径及测试变量。回环端口在沙箱内受限，使用隔离后端、真实 Worker 与受控提供方复验。Node 24.22.1，15142 / 18142，node front/tests/chapterCounterevidence.browser.mjs 从项目编辑章节进入故事理解，确认林渡及四项字段，逐处任务报告「另一位林先生扶住他」，暂停依赖该处的注解，仍采用「林渡本人」和原文明示来源。五种操作分别保存重开，空解释、过期选择均拒绝，实收始终两次。同步 45 后复验本脚本及 chapterConfirmations.browser.mjs（临时副本改本票端口）均通过，保留已有 Vite 提示。
- Worker 对照实收确认约束，改类型和称谓条件未覆盖人工值，未确认的依据与新增陌生人仍采用。另跑 tests/agent_validation/test_reference_reading.py -k counterevidence，1 通过，核对人工指向林渡并排除周宁、冲突来临仍原样回读、独立署名可用。未验真实模型、真实账号撤权、MySQL 争用或 40 布局。不推断所有权、项目写入或真实语义质量。
- 隔离 app.openapi() 对比只变更 RoleChanges 与 CounterevidenceReview，pnpm --dir front run openapi:gen 后移除无关生成尾空行，复比 schema 一致。pnpm --dir front run typecheck 通过。backend 下 uv run --no-sync pylint app 先提示循环闭包、布尔表达式和返回分支过多，修正后 10.00/10。git diff --check 通过。
- backend 下 .venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_identity_{update,corrections}.py tests/agent_validation/test_reference_{reading,disclosure,use}.py tests/test_chapter_one_shot_tasks.py 共 138 通过、2 项独立 MySQL 跳过。后加的单项排除保护用例在上文单列。
- 同步 33 至 506134210 后，复验 pnpm --dir front run typecheck 和 node front/tests/chapterCounterevidence.browser.mjs 均通过，清理本票临时目录。
