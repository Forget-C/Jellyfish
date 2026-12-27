# 21: 指定范围审查与邻接复查

**What to build:** 按镜头、场次或专业主动审查，读取必要邻镜但不扩大修改权限。（S09a 用户故事 50、54、56、58、59、60）

**Blocked by:** 08, 12

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　D-01、D-04

- [ ] 从手写稿或智能稿主动选单镜、单场、多场、覆盖或指定专业审查，发起前可核对范围。手改本身不触发请求。
- [ ] 首次检查场内及必要衔接，单镜变更后只复查实际相关对白、状态、连续性和声音，查看邻镜不取得修改权。
- [ ] 区分已查、未查、资料受限及检查失败，不能将未完成审查显示为没有问题。问题可追到依据及承担处。
- [ ] 必须修正、需人工取舍、可接受风险与优化建议有不同处理，制作能力不足不抹去仍成立的分镜。

## Comments

### S09a 主动只读审查，部分实证

起点 cd4e8061c 含 08、12。d6242d4ad 增加 DirectionRequest.shot_review，示例为 storyboard=true、target=mill、shot_review={"focus":"coverage","scenes":["later"]}。单镜改用 shot_id 指向方案内 UUID。067f07dd0 接预览及回执，ccd3d49ed 合入 af98efa0d，b80d1475f 修正混合授权与遗漏。复用原方案任务、Worker、只读工具、Skill 和结果字典，无数据库迁移。独立 workload 重取 /openapi.json，pnpm --dir front run openapi:gen，去除无关空行，较 af98efa0d 仅 DirectionRequest、ShotReview 两项 schema 变化。

- 21.1、21.2。公开 V2 首次单镜、多场均 422。修后手写四镜无额外请求，授权声音审查后实收查阅及提交两次，Deep Agents 只读反馈含目标和紧邻镜，不含再下一镜。另置同场无关正文，首败泄出该条，修后只读目标条目与相应条目设计。审查任务无法采用，方案重读不变。与等待授权混用曾返回 200，修后 422。邻接按呈现顺序前后各一镜，尚未逐例证明跨多镜对白、状态、声音和非邻接影响追踪。单镜仍携带本场级设计与要求，未按所有专业逐项证明最小外发。
- 21.3、21.4。多场覆盖实收两场与各镜承担位置，保留有效依据不足意见，拒绝越界位置并标未完成。全面审查收到空意见曾漏掉无镜条目，修后定位 c、位置 0、必须修正。界面区分未全面审查、已查、受限、失败与未完成，风险和建议不计必要待办。未逐项验证专业判断、人工取舍、风险接受和制作能力不足处置，不声称真实语义、费用、未知用量或本票全部通过。
- 浏览器最初冷启动及生成客户端时页面重载超时，稳定重放首败找不到审查专业。首次实现误读无任务行，类型检查 TS18048，修复后通过。Node 24.22.1，根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --inspect --adopt，端口 37121、38121。智能稿采用后选择单镜声音审查，合入等待后再验 1a8143a6，三次生成及默认审查请求后只增加两次，只读审查显示已查，方案、媒体请求无变化。六处本票浏览器目录已清理。无独立媒体正对照。
- backend 的 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/architecture/test_execution_boundaries.py -q 首轮 48 通过，期间同步前场等待。修后追加 -k 'selected or direct or boundaries' 42 通过。改动生产 Python 文件 pylint 10.00/10，改动三份 TSX 的 eslint 与 pnpm --dir front run typecheck 通过。全量 pylint 和阶段回归留集成。
