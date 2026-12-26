# 09: 陌生格式的声明式拆分

**What to build:** 让模型描述局部规律，核验后拆表格和多行附注，拒绝执行任意脚本。（S07 用户故事 32、33、61、67、85）

**Blocked by:** 08

**Status:** ready-for-agent

**验收边界**　沿用 S02a 无模型 V1 和受控 V2，经公开任务、隔离库、实际 Worker、Deep Agents、Skill、工具及本地受控提供方验证执行。在 08 的已有规则无法识别而重复规律明确的范围，通过受控提供方取得声明式规则。关联 F682 第 3 步。

- [x] 给出获准的代表片段，识别自定义标题、字段含义、表格列、层级、多行附注、数值和单位。程序从原稿取字，核对位置与取值。
- [x] 只执行受支持且作用范围明确的操作。脚本、命令、任意表达式、不支持的字段和越界规则均不得执行，能定位错误并保留原稿。
- [x] 以误列、少列、嵌套错误和对白中引用标题作反例。规则返回成功仍须检查真实语境、行归属和覆盖，不凭模型声明判定正确。
- [x] 从受控请求、反馈及实际拆分结果查看所用片段与例外。规则不得写故事判断、替代正式保存或被自动推广到其他章。

## Comments

F682 第 3 步。无模型 V1 在 backend 运行 `python -m pytest --noconftest -q tests/agent_validation/test_declared_rules.py tests/agent_validation/test_script*.py`，共 52 例通过。仅支持单字符场头标记加紧随表头、白名单分隔符、含数字的镜号和定层附注。已知列义不能改写。误列时长、少列、孤立附注、伪场头保留原行与原因。未知列名的真实语义仍需核对。

受控 V2 在 backend 运行 `python -m pytest --noconftest -q tests/agent_validation/test_first_read.py::test_search tests/agent_validation/test_first_read.py::test_sufficient tests/agent_validation/test_controlled_rules.py`，三例通过。隔离任务 ac613067d39b4ba38812aa8b48af8fb0 经章节选区、Worker、共享 Agent、事件核对 Skill 和回环提供方，2 次请求、3 个只读工具调用。拒绝 command 并指出字段，越界反馈 outside_scope。合规规则从原稿取得 A01、4.5秒、两行附注和 A02，A03 少列定位至末行，选区外「禁止外发」未实发。首次联验发现屏蔽换行会误报末行截断，工具已按授权片段隔离并保持坐标。分四次串行请求会触及原任务三次上限，复验并行读取，未提高预算。原稿和历史重读不变。仅验证合成规则的受控执行，未证明真实模型推断质量，未写正式剧本或跨章缓存。
