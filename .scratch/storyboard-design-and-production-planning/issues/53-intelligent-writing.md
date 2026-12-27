# 53: 主动智能编写与临时代号

**What to build:** 按本次建议组织表达，验证 Agent 临时代号，保留真实素材引用和已采用决定。（S09a 用户故事 102、104、106、107、110、112）

**Blocked by:** 50

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　F-05、G-01、G-02

- [ ] 主动选择智能编写时按实际用途提供必要设计、制作位置、模型要求、实际参考、当前正文、有关变化及本次建议，未选内容不外发。
- [ ] 允许重组表达或整份重写，核对最新决定、仍适用内容和声画时序。编写时检查语义并沿用相同确定性检查，不自动追加独立审查。
- [ ] 有效临时代号还原成本次合法来源、用途和顺序，过期、未知、重复指向不明及越界代号不能正式绑定，返回可修正范围。
- [ ] 候选与规则正文一样可编辑、可重读，未批准不替换既有正文。缺工具能力时说明并禁用需要工具的操作，手动及规则路径仍可用。

## Comments

### S09a 53 · 388783275 起，已核对 50

复用已确认的受控 V2 公开入口检查外发、工具反馈、回执及未采用保护，真实浏览器检查交互、独立重读与副作用。浏览器模型替身不证明实际网络外发，回环提供方不证明真实模型语义或费用。未观测用量未知。

- 53.1 首败为旧 direction-tasks 请求带 writing 得到 422。d4cb0290a 向 DirectionRequest 增加可选 PromptDraft，沿用 PositionPrompt 的镜头、拍法、位置、用途和有序图片，首次编写 text 可空。示例见 test_plan_staging.py 中的 body，target 为镜头 UUID，storyboard 为 true，writing 为当前单份正文，suggestion 只用于本次。未选工程师声音、其他镜头与原件编号未进入受控请求。加验同名人物时首败缺桌左、桌右，补充已选成员的站位、视线与持物。
- 53.2 0493819b1 使用方案已有 Worker、Deep Agent、plan-writing Skill 和 read_direction_scope，成功任务 2 次文本请求、1 次工具，无追加审查。约束使用现稿、按变化与最新设计重组或重写、回报语义和时序核对，服务端共享位置与素材校验及视频模式检查。52 的动态展开和长度仍待合并后联验。
- 53.3 受控任务按当次随机代号列表核对顺序并还原正式引用。过期、反序、重复、未知、额外代号各 1 次，均失败、无可用候选、提示本次所需素材数及顺序，逐次重读方案不变。准备 1 次及智能 6×2 共 13 次文本请求，无媒体。禁用工具结果后受理 400 且无新增外发。
- 53.4 浏览器首败无智能编写入口。采用前重读无变化，候选可编辑，采用走同一 write_prompt。首次浏览器通过章 e21f12e3、方案 cb74eaf7，修订 11。同步 a1b55cd70 后重取隔离契约，临时客户端 diff -qr -B 一致。只读对照 S10a cccd4bd2c 的 positionBasis、ModelCardEditor，沿用共同设计编写与单位置建议、候选确认约定。画布助手需真实卡片，本阶段不建卡，不签收画布绑定、供应商适配。混合批次留 54。

复建使用无 .env 票树、Python 3.12、Node 24.22.1、pnpm 10.34.10。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 用 tests.simplification_baseline.workload(iter([])) 获取 client.get('/openapi.json')，写完 front/openapi.json 再 pnpm --dir front run openapi:gen，保留原无关空行。无数据库迁移。目标类型检查 pnpm --dir front run typecheck，pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptWriting,ShootingPlanName,ShootingPreparation,ShootingProgress,ShotStill,VideoPrompt}.tsx。backend 下 .venv/bin/python -m pylint app/services/chapters/{plan_direction,plan_writing,direction_agent,storyboard_draft,shooting_plans}.py。受控测试用 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/{test_plan_staging,test_plan_draft,test_plan_still}.py。根目录 37153、38153 空闲时 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --writing。合成 SQLite、隔离文件及回环模型。未单跑 MySQL 或全量，阶段统一协调。

1f46cc3a8 同名成员与后段复验。首次浏览器扩展时 XPath 误用 CSS 选择器，修正后复现候选缺少覆盖和次序提示，抽取共用 videoDraft 和 missingLine。章 34a9de5e、方案 8ed5cadf，图片候选逐项重读与编辑采用后修订 11，视频只授权从 7 秒开始的后段；含后段对白，不含第一段停顿、翻窗背影或前次建议。两任务合计 4 次文本请求，无额外媒体或画布。13 项后端测试通过，目标 Pylint 10，typecheck、ESLint 含 videoDraft.ts 通过。同步 7d8fa73a9 后独立重取契约并生成临时客户端，diff -qr -B 一致。合并 47 的移除检查与 53 受控任务后单独复跑 test_plan_staging.py，1 过。同步 380883617 后复用 55 的 PromptActions 接入两个编辑器。

29d58dc09 复跑 typecheck、PromptActions、ShotStill 与 VideoPrompt 目标 ESLint、--writing 浏览器通过。章 3eee0e68、方案 e365c9c1，位置 8528d05f，修订 11。保留既有 Vite 警告，开发期曾因 JSX 闭合未写完触发热重载错误，最终独立重跑成功。6 次浏览器合成目录、临时生成客户端与临时 lint 缓存已清理，回环端口已释放。
