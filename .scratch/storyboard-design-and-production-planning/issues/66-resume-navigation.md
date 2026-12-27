# 66: 问题、任务与长场次定位

**What to build:** 从章节、待办和任务返回具体镜头、遗漏位置或最新有效草案，保留待答状态。（S09a 用户故事 9、55、56、68、70、121、122）

**Blocked by:** 29, 65

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-01、D-08、H-08

- [ ] 在长场次中从章节、问题、任务及待办分别返回，优先定位到目标镜头、缺失剧本位置、对应片段或最后有效草案。
- [ ] 对等待答复、暂停、候选、局部失败及已完成状态重开，能看清已保存项、最近审查范围、余留工作和下一步。
- [ ] 定位后查看邻镜、返回及恢复未存输入，不丢当前选择，目标已变化时核对真实对应，不按镜号跳错位置。
- [ ] 重开不重跑成功任务、不自动答复或追加授权，已拒绝、暂缓及需人工取舍的项目与原回执一致。

## Comments

### S09a 66 实施和验证

起点 0e1d88753，快进 d8fe4bf91，票树保存 1afa93932 后同步 866b721b9。29 已提供接管、草案和暂缓回执，65 已提供镜头和正文暂存，67 的未交付成果可用。沿用已确认的浏览器、公开 API 和受控 V2，观察真实焦点、选择和输入、回执、独立重读、授权请求与媒体增量。只能证明这组数据下的定位和受控调用。无公共 API、生成客户端、迁移或后端修改。

- 66.1 部分通过。章 275a925b，方案 815628ae，重排前第二镜移到第 20 镜，从章节未交付成果定位，原意图门边等待2 保留。首败等待定位第 20 镜超时。转身遗漏首败缺定位剧本条目，修后可读敲门三声与高亮的转身，返回原问题，重读无空镜头，正式保存后修订 23。任务历史首败焦点落不到 a9b7031d 的回执，修后任务 de5cbe9c 聚焦草案。审查回执和配套待办首败分别缺定位第 1 镜和第 2 镜，修后两镜样本可往返。未将所有入口合成同一个 20 镜任务样本。
- 66.2 部分通过。任务定位保留原有草案、审查范围、已采用和待核对数量、候选、暂缓、拒绝与后续操作。等待和局部失败的既有证据分别见 29、67，未重验所有中断状态，未覆盖全部人工取舍或不同权限重开。
- 66.3 部分通过。配套待办勾选两项，填写保留原有动作，定位第二镜，看上一镜并返回，仍可按原选择和理由拒绝。智能编写首败缺定位制作位置。修后从第二段候选聚焦 7–12 秒视频正文，返回保留视频候选和手填图片文字。刷新恢复沿用 65，未验定位后跨窗口接管或拆合删除后回旧任务。镜头以实际 ID 匹配，位置完整匹配镜头、拍法、位置和用途。
- 66.4 部分通过。编写样例首次定位通过后总调用 8 与预期 4 不符。比较面板的 review 文本遮蔽命令行开关，误执行两种独立审查。改为 comparisonText 保持原分母，纯编写重跑章 3303d5c0、方案 1dc311c4 仅 4 次，混合采用修订 11 至 14。真实语义和费用未验证，未观测用量未知。无新智能入口，本票未另跑 MySQL 接管、全量回归及视频正向对照，留阶段联验。

复建使用无项目 .env 的票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。默认 Node 18 启动 Playwright 失败，切换 /opt/homebrew/bin/node。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。独立 SQLite 和临时文件、真实 Worker 与本机受控提供方。根目录设置 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" 并导出，确认测试端口空闲。合成清晨工厂、敲门转身、人工图片及两段视频，依次执行下列命令。

- node front/tests/planConstraints.browser.mjs 和追加 --long，37110/38110。
- node front/tests/planDraft.browser.mjs --adopt，37113/38113，以及 --inspect --adopt --correct --choices --retry，37128/38128。
- node front/tests/planShot.browser.mjs --writing，37153/38153，以及 --prompt-review，37159/38159。
- pnpm --dir front run typecheck 通过。pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PlanShots,ShootingProgress,PromptWriting,PromptPreview,PlanLocation,ShootingPreparation,UndeliveredProgress}.tsx src/pages/aiStudio/chapter/components/designFocus.ts tests/{planDraft,planShot,planConstraints}.browser.mjs 通过，保留 13 条 console 警告。既有 Vite 样式、动态导入和 Node 弃用警告。

复验 1d846c709 的代码。独立审查章 351567c9、方案 0d71f895 共 8 次，定位后返回仍可混合采用。配套待办章 36ab4fe1、方案 eb85ba24，镜 8e2df17a 修正采用后另加 58bf5c2a。两次配套授权前 11 次，随后累计 17 次，拒绝并刷新回执和两镜一致，媒体无增量。64 合入集成树后在本票树同步 379db1f3e，得到 24ac72862。仅复制方案分支与同一浏览器脚本相交，无冲突，核对编写样例差异，复跑类型检查与上述 ESLint 通过，合计 14 条既有 console 警告。未另跑复制路径。已释放回环端口、清理本票 15 个临时浏览器目录和运行日志。保留原票状态及勾选。
