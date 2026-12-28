# 39: 原文十种分析范围

**What to build:** 逐项追踪首次、更新、选段、身份及专项等十种范围，局部操作不重开无关上游。（S02e.7 用户故事 91、93、94）

**Blocked by:** 10, 12

**Status:** ready-for-agent

**验收边界**　复用 S02e.3 的合成原文和 S02a 受控 V2，经公开章节接口、隔离库、实际 Worker 及适用的 Agent、Skill 和工具，核对实收、必要反馈和章节重读。

**规格对照**　C-02

- [x] 逐一核对 first、update、selection、identity、full、classification、identity_reading、references、story_facts 和 outline 的入口、必要上游、受理依据及实际任务。
- [x] 分别核实模型收到的原文、允许的查证、作用对象和最终结果。每项使用正式默认控制，整章通过不代替专项通过。
- [x] 改稿、更新和选段操作只作用于获准范围。专项不重开无关上游，已确认内容和未处理范围重读一致，不能受理的组合交代原因。

## Comments

[十种范围实收与重读](../evidence/39.md) 已按正式章和草稿分别记录。17 项受控用例通过，新增草稿手工身份直接查指代的回归，强化断言后独立复跑通过。未修改生产逻辑。
