# 59: 单份与连续片段主动审查

**What to build:** 独立核对时序、主体、承接、重复和声音，区分无效输入、待素材、冲突及建议。（S09a 用户故事 95、111、112、113、115、120）

**Blocked by:** 43, 51, 52, 53

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　G-03、G-06

- [ ] 对按设计和智能两类正文分别主动审查单份与连续片段，核对独立上下文中的适用设计、相邻要求、具体引用及能力条件。
- [ ] 注入漏击、提前转身、引用错位、越界、跨段重复、承接跳变及声音断裂，逐项给出实际发现的位置、依据与影响。
- [ ] 分清无效技术输入、必要素材未到、设计冲突及主观优化。无效输入不标可提交，未做可选审查不能单独阻断。
- [ ] 表达问题定位正文，引用问题落到具体来源，规划、镜头、专业或剧本问题回所属层。审查不擅自改稿或改上游。

## Comments

### S09a 59 · e27f4ec2b 起

43、51、52、53 已有模式校验、承接、动态展开及智能编写。契约提交 7fe4fd6de 仅新增 DirectionRequest.prompt_review 可选非空 PositionPrompt 数组，和 writing 分别授权，例为 storyboard=true、target=本镜 ID、prompt_review=[本段展开稿,下一段已存展开稿]。旧调用不变。无迁移。

1. 受控部分通过。首败为公开任务接口 422，复验曾在删引用后提交旧修订遇 409，调整到有效方案后通过。浏览器先受旧视频定位影响，修正父容器后复现缺少独立审查入口。最终章 1292499c、方案 e600f4d9、镜 4edcc738，修订 11。智能编写编辑采用后单份图片和按设计编辑后连续视频分开授权，编写两次加审查两次共八次文本调用。工具反馈核对正文、两段视频能力和相邻要求，无先前建议。未单独走完按设计单份和智能连续两种浏览器组合。单镜同拍法从当前稿连续到后续已存稿，未存的其他位置不发送。图片位置没有绑定的模型能力。
2. 受控通过。注入两声就转身、第八秒补敲、走廊跳变与断音，回显漏击、提前转身、越界、跨段重复、承接跳变、声音断裂。图片受控报告引用错位，首次仅返回序号的断言失败后改为服务端从本次引用还原来源，浏览器核对原件。回环提供方只验反馈与报告流转，不能证明真实语义发现率。
3. 受控通过。混合授权、重复、空列表与空白正文拒绝，越界序号或位置无结果。技术错误、等待素材、设计冲突与可选建议分别回执，审查不签发可制作结论，保存无需先审查。
4. 受控通过。回执分别落到正文、引用、规划、镜头、专业和剧本，无写入按钮。逐项独立重读方案不变，未保存输入保留，画布与媒体调用无增量。无真实费用、真实语义验证，未观测用量未知。MySQL、阶段视频正向对照、全量与全 app Pylint 留阶段复验。

复建用无 .env 的票树 Python 3.12、Node 25.9.0、pnpm 10.34.10，backend 下 uv sync --offline --frozen，tests.simplification_baseline.workload(iter([])) 的 client.get('/openapi.json', timeout=90) 完成后写 front/openapi.json。根目录 pnpm --dir front install --offline --frozen-lockfile 和 pnpm --dir front run openapi:gen，去除生成器空行，深比较只增上述字段。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{staging,draft,still}.py 共 13 过，补具体来源和分类后单跑 test_plan_staging.py 再过。独立 PYLINTHOME 下 .venv/bin/python -m pylint app/services/chapters/{direction_agent,plan_direction,plan_writing,prompt_review,storyboard_draft}.py 10 分。根目录 pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptWriting,ShootingPlanName,ShootingPreparation,ShootingProgress}.tsx 通过。核空闲端口 37159、38159 后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --prompt-review 通过，既有 Vite 和 Node 警告。回环进程退出，四个自建浏览器目录和 lint 缓存已清理。

自动审批拒绝票树保存并同步集成分支的组合命令，理由是其他会话合入风险。依主会话安排仅提交本票，由合并代理在集成树处理 54、56 共享冲突及复验，尤其核对 54 增加 4 次外发后总计 23 次、56 采用确认和回执。

### 集成复验

63bb2c309 上合并 54、56，backend 以票树 Python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 1 过，17 加 6 共 23 次受控请求。根目录 pnpm --dir front run typecheck、四组件目标 ESLint 过。Node 25 指定 CANVAS_TEST_PYTHON 为票树 Python，node front/tests/planShot.browser.mjs 追加 --prompt-review 方案 a1e2f6b9，8 次导演请求，审查不写入，随后三份混合采用修订 11 至 14。追加 --batch-writing 方案 ab20e19b，10 次导演请求，修订 13。均退出 0，既有 Vite 和 Node 警告。
