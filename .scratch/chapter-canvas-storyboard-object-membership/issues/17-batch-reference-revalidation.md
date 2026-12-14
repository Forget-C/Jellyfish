# 17: 批量范围变化与参考修复

**What to build:** 打开批量配置后保持原目标范围，成员或主图变化时允许核实有效选择并修复。

**Blocked by:** 05

**Status:** ready-for-agent

Resolution: completed

- [x] 选择弹窗打开后新成员不自动加入，已选成员移出、失效或参考改变时停止直接应用，保留仍有效选择，明确受影响场次并要求重新核对。
- [x] 对照原图和当前主图，支持更新、改选或清除。资源删除和无主图均能识别，未指定成员保留原造型。
- [x] 浏览器交错打开批量配置、成员变化和主图更换，验证实际影响数量与最终核对一致。已应用后再移动的成员保留参考。
- [x] 通过公开接口配隔离 MySQL 交错批量提交、成员变动、主图更换及资源删除，过期请求不扩大范围或部分生效。

对应本规格用户故事 46、47、48。

## Comments

- `codex-membership17`（`efd58b5a4`）已合入 `codex-storyboard-object-membership`，集成验收修订 `eea021c12`。
- 相关验证覆盖 storyboardReferenceBatch、storyboardReferenceRepair、隔离 MySQL 竞争。
