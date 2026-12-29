# 88: 同版签收与后续交接

**What to build:** 逐项核对故事、场景、布局、历史首败及修复，交接 S01b 与 S13，保留未通过状态。（S11 用户故事 117、118、119、120）

**Blocked by:** 80, 81, 82, 83, 84, 85, 86, 87

**Status:** ready-for-agent

**规格对照**　L-06

**验收边界**　以最终集成版本的公开操作、实际回执、提供方收件及独立重读为准。只复用条件相同且未受影响的记录，业务判定不依赖 Trace 或 Phoenix。

- [ ] 按同一集成版分别清点 120 条故事、A～L 共 72 个场景的各分支和 40 组布局，单列完整、允许部分、需停及拒绝正例。保留通过、部分通过、失败、受阻、未进入、未执行与不适用，未知不记零。
- [ ] 对照预定分母逐步核实展示、选择、授权、受理、发送、完成、生效或采用及重开。逐项核查错目标或材料、越权、越范围、跳审、重复决定或收费、失效后继续、迟到覆盖、丢决定、虚报完成和代删均为零。
- [ ] 逐项对照 S02e.6 第 64、65、80、83、86 票，S02e.7 第 57～63、81、87～89 票及联合复验，S10a 第 05、27、74、77、79、83、95、96 票，S05b 和 S09b 旧记录。保留首败与原分母，追到首个偏差并复验受影响下游，不回填原结论。
- [ ] 向 S01b 交接变更入口、可复建动作、覆盖和差异。向 S13 交接双向发起、完整与受限样本、权限、停止点、预期与禁止动作、实收、决定和待验清单，不携带真实资料、密钥或有效签名。
- [ ] 公共能力与真实接手分列，缺 S10b 实际成果不签完整旅程。注明 S12b、S13、真实质量、真实多账号及实际收费的边界，未通过项保留责任去向。

## Comments

从 `93c4d5bd5` 核对 80～87，快进 `d037b7459` 仅补 85 工作台结果。核对 88 票和 168 条直接依赖。[逐项索引](../acceptance.md)分列 120 条故事、72 场景、40 格、预期与实收、保护指标、历史首偏差和 S01b、S13 交接。分票样本的复建提交及原版记录沿用原票，不作为这个快照的同版签收。只读业务证据，不用 Trace，不改产品，不增测试边界。

- 88.1 部分。完整、允许部分、需停与安全拒绝按路径记录。85 主路径复验 40 格返回，全条件仍部分。工作台原 100 项首轮 37 过、复跑后 39 过，61 未通过。未做同一最终提交全量联跑。
- 88.2 部分。核对能对应的授权、受理、实收、生效和重开，十三项保护总体计量未知。未进入的执行或实际费用不可填零。
- 88.3 部分。保留 85 首败和 86 旧断言、超时及未执行下游。S10b 62.3 原异常未触发，68.3 按原退出专项有据，73.3 未完整计量。
- 88.4 已交出可复建样本，接收方独立观测与全程复验未执行。88.5 边界已分列。15 成对资格、19 与 87 的 S02f.4 E6、34 连续受理、55 原题接答仍受阻。S12b 58 仅联合版，真实质量、多账号、实际收费未验。保留原勾选。

### 前端常规回归首败

Node 24.22.1，独立工作树 `93c4d5bd5`，离线安装申请共享缓存写入受限，改复制本轮 85 的依赖目录，仅读已有依赖。未加载业务 .env。`pnpm --dir front run typecheck` 通过。`pnpm --dir front run test:unit` 首轮回环 listen EPERM、Chromium MachPortRendezvousServer Permission denied、下游视觉夹具 reviewer 未取得及英文资源断言失败。允许回环与浏览器后同命令 156 过、1 失败。未重跑 85 工作台。保留唯一剩余断言 `front/tests/localeResources.test.mjs:35`，English UI messages cover literal calls and preserve interpolation parameters。期望空数组，实得以下六条，待修复后沿该命令复验。

```text
pages/aiStudio/generationCanvas/AssistantDraftNotice.tsx — 本机草稿
pages/aiStudio/generationCanvas/AssistantDraftNotice.tsx — 草稿
pages/aiStudio/generationCanvas/AssistantDraftNotice.tsx — 请核对另一窗口的修改，处理修订冲突后再执行。
pages/aiStudio/generationCanvas/AssistantDraftNotice.tsx — 保存未确认。请核对差异，重新保存画布后再执行。
pages/aiStudio/generationCanvas/AssistantDraftNotice.tsx — 可先讨论。采用草稿请保存修改，沿用已保存内容请取消编辑。正式操作前请核对保存状态。
pages/aiStudio/generationCanvas/CanvasAssistant.tsx — 最多引用 4 份素材
```

[双线审查复验](../review-fixes.md#剩余票双线审查复验)　补齐缺少的六项英语资源，常规测试和类型检查通过。原工作台失败与跨阶段缺证保留。
