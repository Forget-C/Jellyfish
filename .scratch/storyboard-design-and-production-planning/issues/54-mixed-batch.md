# 54: 混合批次与单份重试

**What to build:** 只为选定部分调用智能编写，单份失败可重试，独立成果不丢失。（S09a 用户故事 102、105、107、109、110）

**Blocked by:** 53

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　G-01、G-05

- [ ] 同批选择图片和多段视频，只把明确选中的位置交智能编写，其余按设计编写，逐份核对实际请求及受理范围。
- [ ] 对其中一份分别注入错引用、空正文及结构不合格，按位置反馈首个问题、可修范围与已完成项，不能整批报成功。
- [ ] 只重试所选失败项，其他有效正文、素材指向和参数不重建，已完成部分可保存并重开。
- [ ] 按实际请求计量，同次处理多份不能重复计费，某份失败不暗中改变编写方式或扩大下一次授权。

## Comments

依赖 53 在起点 5d400405f 已合入。沿用 G-01、G-05 已确认的真实浏览器、受控 V2、公开受理与独立重读边界。955b2fa45 实施，277e8c3d0 同步 e27f4ec2b 并解决浏览器模式与端口冲突。无迁移或 OpenAPI 变更。复用单位置编写、现有请求计量与 write_prompt 保存。以已保存的正文及素材为准，没有正文时使用设计草稿。批次勾选、未保存的规则候选和编辑只留当前页面，保存后可重开。

- 54.1 浏览器首败找不到“批量编写”。修后章 ed07cdf0、方案 93227c60，图片及第 7 秒开始的后段智能编写，前段按设计编写，2 份工具查阅及 2 份生成合计 4 次文本请求，实际范围只有图片及后段。受理后无自动写回。
- 54.2 同一后段依次返回错误代号、空白正文和额外结构字段。首败空白正文被笼统归为结构错误，后端及浏览器均复现。修后依次提示素材顺序、仅补写本位置正文、仅提交正文与核对说明及代号，失败不产生有效候选，其他位置可保存。test_plan_staging 受控提供方验证合计 17 次请求，含准备 1 次、智能成功 2 次、5 组代号反例及 2 组正文结构反例各 2 次。
- 54.3 首败无单份重试，后段修正后 1c78990c、4d1d26e7 三次重试均只外发后段。接着缺少批次内保存，等待 PUT 时页面已关闭。补齐后章 4b31f094、方案 970e1fd8 从修订 10 到 13。先保存图片并从另一会话逐份重读正文及素材，后段三次重试期间方案保持原样，再分别保存两段视频，另一会话重开看到图片新正文。视频与图片配置、镜头、画布及媒体调用无变化。
- 54.4 首次将方案累计请求当成单任务请求，断言 14 与 2 不符。修为逐任务 stages 计量，方案累计另对照提供方请求。图片 2，规则位置 0，后段 4 次尝试累计 8，总实发 10。无自动切换，失败后只能针对该位置重试或清空后重新选择。未验证真实语义和费用，未观测用量未知，单票未运行 MySQL、阶段正向视频对照或全量回归。

复建在无项目 .env 的票树使用 Python 3.12、Node 24.22.1、pnpm 10.34.10。backend 下 uv sync --offline --frozen、.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py（1 过）、uv run pylint app（10.00）。根目录 pnpm --dir front install --offline --frozen-lockfile。确认 37154、38154 空闲后运行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --batch-writing，使用隔离 SQLite、文件与本机受控提供方。初版 typecheck 曾发现未使用 save 和联合类型访问错误。补齐保存并收窄类型后运行 pnpm --dir front run typecheck 与 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{BatchWriting,ShootingPreparation,ShotStill}.tsx src/pages/aiStudio/chapter/components/stillDraft.ts。

同步 52 后复用 PromptPreview 展开与覆盖提示，章 dc27fbf1、方案 1048ad8d、修订 13，再次通过 --batch-writing、typecheck 与目标 ESLint。既有 Vite 样式及动态导入警告保留，8 次浏览器临时合成库、存储和缓存已清理，端口已释放。
