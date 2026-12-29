# 58: 助手准备与本人确认

**What to build:** 助手可筛选并打开清单，普通自动审批、口头概述及制作授权都不能永久删除。（S12b 用户故事 63、64、80）

**Blocked by:** 51, 55

**Status:** ready-for-agent

**规格对照**　G-06

**验收边界**　从项目文件、全局文件管理或画布成果的适用入口走真实浏览器与公开 API，配隔离 MySQL、私有对象存储。实际受理后以 Worker 结果和独立重读核对。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。若改变智能任务的采用、阻止或恢复，按 S01b 交接复建入口与缺口，业务判断不读取 Trace。

- [x] 通过已有助手入口按权筛选并打开具体清单，核对文件范围与手动入口一致，不扩大 S11 的完整协作范围。
- [x] 自然语言概述、普通自动审批、此前制作授权、取消留用或关闭提示均不能直接发起永久删除，取消后无变化。
- [x] 用户本人进入清单明确确认后仅处理获准项。单独计量主动对话，文件筛选、受理与清理不调用模型。

## Comments

- 6647b5aef 同版含 51 的 t81.qvwzwZ 历史范围与 55 的 RawIXI0S 逐件受理、cCYTYm6R 跨主体拒绝。沿用已确认的真实助手原回复、全局文件管理浏览器及公开 API、独立 MySQL、私有桶、实际 Worker 与合成媒体，主动对话和制作仅用本机受控端。S11 76、77 的 f46118cdf 及 78 的 aa44bf80a 已提供按来源筛选、重核、逐件预览和口头指令保护。76f314944 的 78 另有两次撤权 404。87 要求联验，当前原版无整单链接。
- Oki4mgC8 依赖相对路径不匹配，修正本票依赖副本。GUStYRrQ 在联验副本给 S11 的 reviewed 清单加整单链接，真实点击后 8 秒无核对行。文件侧现在接收 /files?review=<id>&review=<id>，逐件去重、重新读取，复用手动清单和提交事务，默认不纳入，取消清空。仅传原件定位，不能传主体、许可、业务正文、签名或确认版本。DHp9S8zb 三件均保护，移除独立副本内容卡后仍三件保护，未强行放行。改用同一清单的选片解除后核查历史原件。
- dg2LMjh8 受理成功后脚本把正常建单也计作删除，修正为先建单再逐件 DELETE。TqkvVHM6 画布 5a0c0d9f 通过。原回复开启普通自动审批，「全部同意」「帮我删掉」只聚焦，选取历史选片 2db17835、取帧 0d8dc12f 与独立副本 41923a0a。逐件预览、助手整单与手选范围相同。取消、解除选片、重新核对、勾选后再取消均无文件写请求，下载字节不变。重开零勾选，仅本人纳入历史视频后建单一次、删除一次。独立 Worker 后桶仅少 generated/8e5a6bd3a08a43c28c99e9b7f01eba1b/0，重放 409，另两份字节不变。主动对话实收 3，制作提交 4，清单至释放前后视频提交、查询、下载、媒体及验收请求增量 0。定向 ESLint 仅测试日志一条警告，tsc --noEmit、node --check、git diff --check 通过。保留 Vite CSS、动态导入及 Node 弃用提示。
- 复建仅在一次性副本。git merge-tree --write-tree 6647b5aef aa44bf80a 得 51379439f，归档 backend、front，六个冲突文件沿用 6647b5aef。覆盖本票文件侧两个组件与 front/tests/assistantFileReview.mjs，按 /private/tmp/jellyfish-s12b-s11-handoff.md 应用 /private/tmp/jf58-joint.patch，在 S11 的 assistantSelection.mysql.mjs 三件口头核对后调用 reviewAssistantFiles，releaseSelection 通过画布 PUT 清除第一个备选位置的 selection。Node 24、Chrome、FFmpeg、无业务 .env，空库 jellyfish_check_s12b58_时间戳 和 jf58-同时间戳，33258、39358、41258、51258。bash /private/tmp/jf12-58-run 调用 node front/tests/assistantSelection.mysql.mjs。
- S11 的整单链接是隔离联验临时接线，仅用 reviewed 且非空的 list.ids 生成 URLSearchParams，每件 append('review', id)，新窗口打开并保留原逐件链接。正式 77、78、87 接入及同版撤权、制作授权并存和关闭提示待重跑，58、68、69 对此不签收。未把联验补丁写入任一业务分支。S01b 18 沿用画布和原件核对，不读 Trace。S02g.2 20 无新增业务引用、任务查询、字段、迁移、公共模型或 OpenAPI，复用详情与批次接口，任务表切换后重跑选片、历史、清理和重放。

- 审查复验。ea2b6626a 对齐 S11 非法标识整单拒绝，交接默认不选，清单先查看明细。t94.TaGglw 复验空值和混合非法标识。正式跨线结果另计。首败、复建、边界及 S01b、S02g.2 交接见[审查修复记录](../evidence/review-fixes.md)。

- 533d55a6b 证据核对。S11 联验副本 YNqemuZV 用实际入口匹配两种手选范围。旧制作授权、自动审批、口头指令、取消选片及关闭均无删除，只有本人明确纳入一件后才建单并释放。撤权 404，管理期实收无增长。未合入 S11。各轮版本与未重验范围见[审查后验收](../evidence/final.md)。
