# S05a.6 Standards 独立审查

在 /private/tmp/jellyfish-s05a6 读取 git diff --merge-base f7c28f86b、git ls-files --others --exclude-standard 和 git log f7c28f86b..HEAD --oneline。154 个文件，99 条提交，无未跟踪文件。只读静态审查，未独立执行应用、构建或测试。对所有变更 Markdown 逐一检查本地链接目标存在性，不据此确认验收结果。

## 明确规范项（低，四处同一规则）

docs/development/standards/development.md:11「新增或修改公共接口、非显然业务规则、复杂函数或类时，注释说明职责、约束与必要的参数/返回值」。以下新增函数包含多阶段数据准备、页面操作、回读及特殊断言，均无说明职责和约束的注释。建议各补一句关键前置条件和副作用。

- front/tests/actorUpdateLayouts.mjs:9–85，actorUpdateLayouts 假定 edited[1] 是库演员，先 PATCH 库资料制造差异，最后正常结束时还原。应说明快照顺序和临时修改。
- front/tests/candidateRecoveryLayouts.mjs:8–128，candidateRecoveryLayouts 要求三项已归档且未建档，末尾对整个项目任务及受控端计数做精确断言。应说明使用独立项目且没有其他任务的前提。
- front/tests/castLayouts.mjs:8–123，checkLayouts 依赖换角后原套和重制套的关联及来源文件所属任务，验证往返未改选角、未产生额外调用。应注明各阶段对象含义和不变量。
- front/tests/portraitListLayouts.mysql.mjs:62–151，check 对同名演员、角色与来源执行多步往返，依赖 entries[1] 为默认演员，限定子集时会跳过组合。应说明夹具顺序、筛选及只读范围。

## 另报测试可靠性（静态路径，非独立复现）

front/tests/portraitListLayouts.mysql.mjs:60–64、154–163 允许 S05A3_LAYOUTS 选择组合。任意无效键如 typo 使每个组合都提前返回，最后 assert.deepEqual(failures, []) 仍成立。有效与无效键混用也会漏验。建议在开始前拒绝未知键，结束时核对实际完成集合。证据 36 默认命令未指定子集，不能据此断言该次漏跑。

## 判断性气味（非硬性规则）

- possible Duplicated Code / Shotgun Surgery。front/tests/actorUpdateLayouts.mjs:6–7、18，candidateRecoveryLayouts.mjs:5–6、10，castLayouts.mjs:5–6、11，portraitListLayouts.mysql.mjs:152–157 分别维护十种尺寸和主题语言笛卡尔积。规格变更需同步四份，且组合键顺序和分隔符不一致。可共享组合枚举，保留各自键格式及键盘、触屏策略。
- possible Mysterious Name。front/tests/castLayouts.mjs:8 的 checkLayouts 在 front/tests/copyRemakeJourney.mysql.mjs:409–410 与同文件另一项演员资料更新布局检查并存。可改为 checkCastLayouts 明示范围。
- Data Clumps 已按对象传入，未见进一步拆分收益。Primitive Obsession 与 Repeated Switches 未发现值得新增类型或分派的重复领域逻辑。Feature Envy、Message Chains 中 Playwright 定位链和公开 JSON 读取符合既有测试方式。Divergent Change 涉及同一编辑器的两个独立修复，尚不足证明职责需拆分。Speculative Generality、Middle Man 中 submitRef 有实际焦点恢复调用方且对应组件持有按钮。无新增继承关系触发 Refused Bequest。

## 审查边界与来源

按 review-sources.md、AGENTS.md、GLOSSARY.md、development、frontend-interactions、management-ui、documentation、commit-convention、guides/frontend、architecture/frontend-layout、两处 contributing、front/tests/README.md、package.json、browser-suites.json、frontend-checks.yml、issue-tracker、triage-labels 与本功能规格核对适用条款。按 code-review 第 3 节跳过工具已自动执行项。documentation.md:5 排除技能专属产物的长期归档要求。front/tests/README.md 的 *.browser.mjs 清单要求不能直接套用到独立 MySQL 用例，CI 默认范围不代表这些用例已执行。未发现其余可明确定位的规范违规。
