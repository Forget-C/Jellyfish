# 11: 简单场次智能草案

**What to build:** 从已核定设计发起受控单场生成，提交可重开的候选并明确待审状态。（S09a 用户故事 4、5、8、21、30、31、121、129）

**Blocked by:** 01, 05

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-04、B-01、D-01

- [ ] 从已核定专业设计选择一个简单场次，查看本次范围并主动批准。仅实际获准部分进入任务，本次建议不改共同设计。
- [ ] 清晨工厂空镜直接细化已有摄影要求与汽笛声，不增加固定安排轮次、无关专业任务、人物或新事件。
- [ ] 需要工具的步骤在缺少工具能力时禁用并说明原因，手动工作保留。核对受控端实收、工具读取及提交反馈，输入对应实际采用的剧本和设计，不携带无关章节或未授权资料。
- [ ] 返回方案能重开草案、定位待审位置和原任务，未审候选不替换正式分镜，未选场和已有人工设计保持。

## Comments

### S09a 单场受控验证

8b01410bd 起步，01 与 05 已合入。67a76339f 复用方案方向任务与进度，1052f939c 合入 06，5cde35cda 补共享执行核对，06570d30b 合入 08。未迁移。原请求新增可选 DirectionRequest.storyboard，默认 false。以隔离 workload 的 /openapi.json 运行 pnpm --dir front run openapi:gen，只有该请求变化。合并保留两票镜头契约。

- 11.1、11.4、01.3、01.4 联验。Node 24.22.1、Chrome，根目录运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs`。独立 37111、38111，合成章 9377d966、方案 e4b9963f、任务 e18d9594。真实界面采用固定全景，勾工作和拟生成第 1 场、仅查阅第 2 场。预览无新增任务。点击授权后只生成第 1 场，原方案重读相同。从设计进度、重开方案、任务历史返回及刷新均看到原任务、待审、本场条目和声画拍法，未建画布、无媒体请求。模型禁回传后禁用授权并提示，手写仍可输入。首败等待授权按钮超时，中途清理生成客户端空行触发热重载，后续从列表返回任务中心需先退出列表，修正测试后通过。四个本票临时浏览器目录已清理。
- 11.2、11.3、11.4。无 .env 的 backend 下 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_shooting_factory.py tests/architecture/test_execution_boundaries.py -qs` 共 42 通过。首轮样本漏摄影画幅，补齐后首次业务失败为 storyboard 字段 422，后续覆盖回执缺失，接共享执行时漏操作层导致 ValueError。修后任务 b0789a4d 以公开 API 保存人工镜头，真实 Worker、Deep Agents、plan-storyboard Skill 和本地 HTTP 提供方实收两次文本请求、一次 read_direction_scope、零纠错，另有上游身份一次。工具反馈包含实际清晨工厂空镜、汽笛与固定全景，排除另场内容、快速推进和未批准的人工镜头。回执仅一镜，dawn 被覆盖，任务重放同号，原稿与人工内容不改。混合授权、空目标、非场次、夹带建议均 422，错引另场条目任务失败，无回传能力 400。
- 本票验证到待审草案，12 独立审查、13 正式采用、多场、接管与跨任务累计另验。按现有共享执行规则检查两层次数、资格及覆盖，沿用方案 Worker 的模型核准、用量和回执。未验证真实语义或费用，未观测用量未知，视频正向对照留阶段联验。前端 pnpm --dir front run typecheck 通过。
- 合并后 backend 下 `.venv/bin/python -m pylint app` 仅报 plan_direction.py 的 R0911。删除分镜分支的重复返回，复用非美术、摄影的原返回，`.venv/bin/python -m pylint app/services/chapters/plan_direction.py` 10.00/10。重跑上述 test_plan_draft.py，任务 a3f4715a，1 通过。
