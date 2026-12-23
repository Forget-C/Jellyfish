# 02: 原文选段与精确定位

**What to build:** 从重复场头、短对白和跨行字段找到原处，歧义时保留待核对。（S07 用户故事 2、61、63、71）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　沿用 S02a 无模型 V1 与实际业务契约，以合成原稿核对输出。沿用 S06f 所用的原文单元与选段契约，先验证转换输入中的具体出处。关联 F682 第 1 步。

- [x] 同一章放入重复场头、相同短对白、引号、换行及跨行字段。分别指定不同出现位置，核对取得的原字、顺序与所属原文单元。
- [x] 核对「镜 01，近景，4 秒」整行和单独时长的定位。对白内的相同短语不得误定位到标题。多处不连续依据分别保留，不吞入间隔文字。
- [x] 只有短摘录且仍有多个合理位置时保留定位疑问和原始依据，不猜第一处。超出授权的选段不能借邻文读取扩大可用范围。
- [x] 同一契约区分可无损移动、原句仍在但语境已变和已无法定位，记录能复查的位置与失败范围，不为定位另调模型。

## Comments

- 从 5cebc2012 起，S02a 无模型 V1 使用合成稿调用 `locate_script_sources`，不保存。批量传入 `Selection("body", quote, offset=全文绝对位置)` 可指定重复跨行字段；返回原单元顺序和 Unicode 半开区间。
- 首次缺少入口；相邻授权未合并、越界授权被接受、改稿缺少原范围、重复跨行无法指定、布尔坐标误授权均先失败后修复。于 backend 用原仓虚拟环境执行 `python -m pytest --noconftest -q tests/agent_validation/test_{script_locations,source_locations,source_units,source_revision,selection_scope}.py`，28 项通过。全量 Pylint 由集成分支统一核对。

审查回归　授权区间合并逻辑由定位与结构解析共用。五票合成用例与原有定位、结构、覆盖、授权和改稿回归共 84 项通过。
