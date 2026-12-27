# 60: 提示词有限修正

**What to build:** 按同一问题上限修正表达或引用，复查新增错误，设计问题回到所属层。（S09a 用户故事 67、106、112、115、118、120）

**Blocked by:** 27, 56, 59

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　D-07、G-06、G-07

- [ ] 只对批准的表达或引用问题给出修正候选，复核原错误、相邻片段及新增阻断，采用前比较整份正文。
- [ ] 同一问题默认一次，取得有效新依据或实质进展且授权、额度、复查余量均允许才再试一次，切换方式或重启不重置。
- [ ] 故意让修正引入新错、无进展、需创作者决定或超限，及时停止并保留原可用稿与诊断，无额外结束确认。
- [ ] 分别统计发现、实际解决、仍存和新增问题，设计错误交还所属层，受阻不计修复成功，独立有效正文全部保留。

## Comments

### S09a 60 · 受控验证

以含 27、56、59 的 dd148f5d0 开始。27 对同义问题、分批、接管及额度极限的未验范围不变。D-07、G-06、G-07 使用既有真实浏览器、公开方案和任务 API、隔离库 Worker、Deep Agents、Skill、工具及本机受控提供方。独立检查实收、候选回执和方案重读。浏览器不能证明真实外发，受控结果不能推断真实语义、费用或未知用量。

契约 cb1cf3991 在原导演请求上可选增加 prompt_correction，例如同版、同镜、storyboard 为 true 时传 `{"review_id":"本人审查任务ID","index":0,"retry":false}`。旧请求不变，返回复用 writing、text，素材代号依原顺序核对，禁止换绑。无迁移。共用章节分镜执行与预算，语义计量仅新增修正 Skill。同步同会话 e5bb54620 时解决 OpenAPI 和浏览器端口冲突，保留迁移预览与新增模式。

- 60.1 受控通过。首个合法请求 422，浏览器首次等待授权按钮超时。修正后依据本人审查回执取回原稿，拒绝越界、待素材、建议和上游问题。连续片段回执发现 6 项，批准漏击一项，候选核对相邻片段及整份文本，保留原稿后重读无变化。另验单份引用表达，候选保留两份素材，5 项发现解决 1 项，仍存 4 项。
- 60.2 部分。相同审查与序号另发请求返回 409。每轮含查阅、提交和独立复核。默认 3 次，重试授权下发现假进展即停，字段名 intent 曾误作新依据触发多余外发，限定为原镜文字。未跨多份新审查回执识别同义问题，未模拟切换方式、重启接管及耗尽预算。
- 60.3 受控验证新增阻断、无进展、创作者决定与两次停止。新增错误首次仅回数量，修后列出所属层、位置、依据与影响。无额外结束确认。
- 60.4 受控样本按单项授权核算，新增阻断即使返回 resolved 为真仍计解决 0，保留原稿，另列新增。设计冲突由原审查报告指向所属层，不改变上游。原方案全部正文与引用通过公开重读比对，未覆盖多项并行修正。

复建与结果（6a1d329cc，票树无 .env，Python 3.12、Node 25.9.0、pnpm 10.34.10）

1. backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 使用 tests.simplification_baseline.workload(iter([])) 启动隔离 API，client.get('/openapi.json', timeout=90) 成功完整写入 front/openapi.json，再从根目录 pnpm --dir front run openapi:gen，剔除生成器无关末尾空行。深比较相对 e5bb54620 只增 DirectionRequest.prompt_correction、PromptCorrection。
2. backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 通过 1 项。首次沙箱绑定受限，以获准本机回环复验。23 次原路径、3 次修正，另 6 组各审查 2 次，4 组各修正 3 次，2 组各修正 6 次，合计 62。有效引文“交代流向”和进展“桌左”各触发一次追加，复查后停止。PYLINTHOME 使用独立目录，.venv/bin/python -m pylint app/services/chapters/{plan_direction,prompt_review,storyboard_draft}.py 10 分。
3. 根目录 pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptWriting,ShootingPreparation,ShootingPlanName}.tsx 通过。确认 37160、38160 空闲后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --prompt-correction 通过。方案 ba3e7639，11 次导演请求，另三份混合采用修订 11 至 14。既有 Vite 与 Node 警告。回环端口已释放，三份浏览器目录、独立 lint 缓存与临时日志已清理。MySQL 接管与并发、阶段视频正向对照、全量回归待阶段验证。
