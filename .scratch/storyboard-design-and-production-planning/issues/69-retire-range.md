# 69: 缩小范围与退出保护

**What to build:** 核对任务、人工成果及真实使用，缩小或放弃方案不接管或撤下独立画布。（S09a 用户故事 10、48、100、121、127）

**Blocked by:** 62, 67

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　H-07、I-08

- [ ] 缩小范围、删除一镜及放弃未交付方案前，显示受影响的未交付内容、人工文字、在途任务、待办及真实使用。
- [ ] 取消后重开仍有原对应。确认后只调整批准范围，其他方案、已保存的独立成果及共享文件不受影响。
- [ ] 已有独立试拍画布时核对原归属和内容保持，方案移除镜头不隐含撤下已交付项，不能接管自由画布。
- [ ] 回到未完成位置能查剩余任务与结果，真正配对、卡片变动、成对删除和历史释放分别留后续联验。

## Comments

### S09a 69 · 追加验收

直接前置 62 拆合的制作明细、67 未交付进度已入树。379db1f3e 起步，ce227e707 首轮实现，2372ae3af 同步 66、68。故事 10、48、100、121、127，H-07、I-08，复用已确认的浏览器、公开 API 和本机受控 V2。界面核对可见影响，独立读取核对正式对应，受控回执可证任务阻止和请求增量。不能推断真实模型效果、费用、未观测用量、跨事务竞态或已配对交付行为。

- 69.1 删除镜头、移出第 1 场、放弃拍摄方案依次首败，分别等不到受影响的未交付成果。复用原拆合明细核对人工声画、拍法、位置、正文、待办和使用。移出按正式条目匹配，包含跨场镜。删除等待可见在途任务读取完成。放弃按同修订详情及既有预览令牌核验，保留编辑与在途保护。列表修订刷新曾卸载刚打开的放弃预览，两个 GET 都是 200，改为只重建复制入口。
- 69.2 取消后重读未变。移出保存空范围、关窗重开再纳入 mill，镜头、图片安排、视频安排和正文逐项一致。删除单镜后图片和动态承接两处引用清零，原件仍可读。放弃后原方案 404，独立方案重读一致。另跑 S08 --discard，本机受控导演任务 c2ed6cf5 在途阻止确认，完成后旧令牌失效，窄屏重开确认，副本共享文件仍受保护，独立读取只剩副本使用，媒体请求为空。该对照在调整列表重建之前通过。
- 69.3 以已有 S08 独立试拍入口作为合成前置。章节 6756dac0，方案 640460a8 修订 16，镜头 27bcb737。缩小、重开、删除、放弃后完整试拍详情与画布清单一致，任务和三类请求无增量。业务代码无画布、卡片或媒体写入。
- 69.4 重开核对在原位置保留的制作结果。任务定位与继续沿用 66、67 已有证据。本票没有将真实在途智能编写与移出、删除合成同一用例，未测其他用户不可见任务。真实配对、撤下、成对删除、卡片变动及历史释放待 S09b。未跑全量、MySQL 并发或阶段视频正对照，无迁移及公共契约变更。

复建用无 .env 的票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。在 backend 运行 uv sync --offline --frozen，在根目录运行 pnpm --dir front install --offline --frozen-lockfile。确认 37169/38169 及 16854/17854 无占用，分别运行下列命令。两组均由浏览器脚本独立准备临时 SQLite、文件、本机提供方与 Worker。

```sh
CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --exit-plan
CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/shootingPreparation.browser.mjs --discard
pnpm --dir front run typecheck
```

历史复验中原进度区定位被误改，已还原。原窗连续点击重新纳入时保存按钮未启用，改按验收路径先重开再纳入，未判定连续点击原因。ESLint 冗余双否定已去除。既有 Vite 样式、动态导入和 Node 弃用警告仍在。

补验先发现多行人工正文逐字不符，保留换行后又发现 0–7 秒缺正文待办未标明。与 67 共用正式正文匹配后，--exit-plan 全程通过，章节 0fa6c3e3、方案 a5c60698、镜头 1abf1e7f 修订 16，7–12 秒正文含换行与“停稳”原样可查。typecheck 和以下命令通过。四端口释放，已清理本票独立依赖、日志、12 个浏览器输出目录及 S08 临时目录。

```sh
pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PlanShots,ProductionImpact,ShootingPreparation,UndeliveredProgress}.tsx src/pages/aiStudio/chapter/components/planBoards.ts src/pages/aiStudio/project/ProjectWorkbench/tabs/ShootingPlanList.tsx
```
