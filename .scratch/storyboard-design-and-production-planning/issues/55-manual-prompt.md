# 55: 手动编辑与撤销

**What to build:** 提示首次直改视频正文的风险，允许取消、保存和撤销，不反写镜头或共同设计。（S09a 用户故事 110、117、118）

**Blocked by:** 50

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　G-07

- [ ] 首次直接编辑分镜生成的视频提示词时提示可能偏离拍法，提供返回设计的路径，仍允许继续手工微调。
- [ ] 取消、保存、撤销分别核对当前整份正文，撤销能找回修改前有效内容，不凭字数评估修改性质。
- [ ] 只编辑当前用途和位置，重开核对其他图片、前后段、素材指向与参数未被连带覆盖，不反写镜头或共同设计。
- [ ] 直接编辑及撤销不调用模型判断哪些句子由人写过，不隐式重写其他正文。

## Comments

基于 a1b55cd70，50 已有按位置读写和来源校验。沿用故事 110、117、118 与 G-07 的浏览器、公开 API 及无模型 V1 边界。仅复用 write_prompt，无公共契约或迁移变化。

- 55.1 通过。视频开始编辑即显示风险和返回本镜设计的链接，核对本镜锚点，仍可继续微调。
- 55.2 通过本页一次撤销。首次图片取消按钮等待超时，补齐后合成章 4209e1a6 修订 10 通过。第二轮图片撤销按钮等待超时，补整份修改前全文和保存后恢复。只在当前页面刚保存的方案修订提供一次撤销，不跨刷新、切换页面或后续修订。没有旧稿时可取消，撤销需已有有效正文或规则稿。无字数及作者分流，智能既有稿待联验。
- 55.3 通过。章 c595026c、方案 f9ec2b29、镜 f0bf53dd 修订 12。合成双段视频、独立图和四处素材指向，桌面与 375px 重开，依次取消、追加柔光、保存、撤销图片和首段正文。核对 PUT 回执及独立 GET，逐位置全文及引用、镜头、设计、两段视频和图片配置一致。
- 55.4 通过受控计数。准备后模型、媒体请求、任务及画布无增量。真实语义与费用未验，未观测用量未知。未跑 MySQL、阶段正对照和全量回归。

无项目 .env，Node 25.9.0、pnpm 10.34.10、Python 3.12.7。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 首次沙箱禁止回环绑定，获批复跑 1 过。根目录核空闲端口 37155、38155 后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --edit-prompt 通过，既有 Vite 和 Node 警告。pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptActions,ShotStill,VideoPrompt}.tsx 和 pnpm --dir front run typecheck 通过。回环进程结束，四个合成目录已清理。

同步 7d8fa73a9 后 typecheck、含文件保护的 test_plan_staging.py 和 --edit-prompt 再过。章 a137f6c1、方案 40013fad、镜 f48c7b4c 修订 12，已清理第五个合成目录。
