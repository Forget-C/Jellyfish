# 56: 已有正文全文核对

**What to build:** 规则、智能及人工正文更新一律先对比，逐份保留、编辑后采用或批量确认。（S09a 用户故事 106、107、117、118）

**Blocked by:** 53, 55

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　G-01、G-07

- [ ] 分别对规则、智能和人工已有正文请求更新，通过公共差异核对查看新旧全文、变化原因、适用设计和当前选择。
- [ ] 一份正文对应一个制作位置，可逐份保留、采用、编辑候选再采用或批量确认所选整份，不能自动按句拼接。
- [ ] 切换编写方式、少量手改与整段重写均需同样核对，不按作者、改动量或是否人工修改分流。
- [ ] 拒绝或取消后原稿与无关引用不变，采用后重读为确认内容，不暗中拼回旧要求，也不购买下一次生成。

## Comments

基于本会话集成 5763a2990，53 的真实任务回执与 55 的编辑保存、取消、撤销入口已具备。故事 106、107、117、118 对应 G-01、G-07。沿用已确认的浏览器、公开保存接口、独立客户端重读与受控 V2 请求记录，观察全文覆盖、漏写、引用误改和额外调用，无法证明真实语义、费用、未观测用量或并发接管。

1. 共用 TextComparison 展示位置、设计、修改原因、前后全文和当前选择。智能候选首次缺少正文全文核对，3 秒超时，加入后重跑通过。
2. 首次混合批量找不到按设计重新编写。增加入口后按稳定位置选择整份，选中后改稿会取消旧选择。沿用单份保存 API，逐份核对递增修订、全文和有序引用，失败即停止并显示已采用份数，非原子提交。失败中断未专测。
3. 受控图片智能候选修改后单份采用，再人工整段改写。第一段视频追加柔光后改按设计重写，第二段视频智能候选编辑后采用。批量含三份，另一客户端重读逐份核对正文、引用和依据。初次定位误取已过期的智能回执，其复选框禁用，改为定位可采用候选。方案 cf43b1ec 修订 11 至 14 通过。
4. 两次明确授权智能编写共观测四次受控提供方请求，确认不再外发，未增加媒体调用或画布。阶段视频正对照另验。

无项目 .env，Node 24.22.1、pnpm 10.34.10、Python 3.12.7。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。缓存读取和回环绑定初次沙箱拒绝，获批重跑。根目录 pnpm --dir front run typecheck 首次缺修订参数，修正后通过。pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptActions,PromptComparison,PromptWriting,ShootingPlanName,ShootingPreparation,ShotStill,VideoPrompt}.tsx 通过。未改接口、数据库或共享执行基础设施。自动审批拒绝提交并同步集成分支的组合命令，提示跨会话风险和此前类型检查失败。需集成代理合入后复验动态预览与编辑、采用共存。

最终复建在根目录确认 37153、38153 与 37155、38155 空闲，分别运行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --writing 和同命令替换为 --edit-prompt。两项退出 0。前者方案 5672e0d3 修订 11 至 14，图片候选先保留、重读不变，再编辑采用，随后三份混合确认。后者方案 abfa3721 修订 12，取消与撤销恢复含引用的原稿，无新增请求。保留既有 Vite 与 Node 警告。浏览器及回环服务已退出，七个合成目录和本票日志已清理。代码提交 a3346d2a8，当前集成 c0ba31f6d 未同步。

### 集成复验

c0ba31f6d 上同时保留 BatchWriting 和 PromptBatch。pnpm --dir front run typecheck 及 ShootingPreparation、ShotStill、VideoPrompt 的 ESLint 通过。Node 24 指定 CANVAS_TEST_PYTHON 为票树 Python，node front/tests/planShot.browser.mjs 追加 --dynamic 方案 2c43cc71 修订 7、--writing 方案 8556d4c2 修订 11 至 14、--edit-prompt 方案 1cd6fe84 修订 12，退出码均为 0。既有 Vite 与 Node 警告。
