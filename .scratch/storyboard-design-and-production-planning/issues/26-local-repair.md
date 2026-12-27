# 26: 补漏与局部修正复查

**What to build:** 先在候选上补声音或动作收尾，复查目标和邻接处，新阻断不替换旧成果。（S09a 用户故事 58、61、62、64、65、120）

**Blocked by:** 21

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　D-04、D-05、D-06

- [ ] 对漏掉声音和缺少动作收尾分别提交局部修正，只查本问题、既有尝试、允许范围、保护内容与必要邻镜。
- [ ] 先更新候选，再复查原问题、相关要求及邻接对白、交接状态和声音，未授权邻镜保持原内容。
- [ ] 分别制造修正无效、新增阻断和部分解决，保留原可用稿、诊断及独立有效部分，不将问题稿正式采用。
- [ ] 新增镜头、调序、删内容或改重要创作决定停在人工取舍，不因批准眼前变化启动下一轮。

## Comments

从含 21 的 161f2f118 起，533456ba4 单列公开契约，d5617f6ea 接入补漏与采用，567ecd086 补历史、诊断与浏览器。没有迁移。隔离 workload 从本树 API 获取 /openapi.json 后运行 pnpm --dir front run openapi:gen，剔除空行，仅 DirectionRequest 描述和 ShotReview 变化。原请求继续只读。示例为 storyboard=true、target=mill、shot_review={"focus":"sound","shot_id":"方案内镜头 UUID","correction":"遗漏汽笛"}，补动作收尾选 blocking。沿用原 Worker、Deep Agents、只读工具、共享用量检查和 adopt_draft 回执。

- 26.1 部分核验。公开请求首败 422，修后分别触发补声音、补动作。三镜合成样本手写厂房、门动、远处秘密，第一镜补声音，提供方未收到第三镜或其正文。空问题、无目标、非支持专业均拒绝。再次修正第二镜首败未见前次提前转身，修后同发起人、章、方案修订、镜头、专业和问题读取前次候选及诊断，不含前次补声问题。邻镜限前后各一镜，沿用部分场级设计和要求，未逐项证明最小外发。
- 26.2 部分核验。查阅、提交、复查实收三次，复查收到追加后的候选和原邻镜，采用前方案未改，采用后只有原编号声音或画面末尾变化。复查要求核对交接、对白、动作和声音，未逐项验证真实语义。
- 26.3 部分核验。重复原文、提前转身冲突、门仅半掩均无法采用，保留原稿和先前补声。部分解决且未报告意见首败诊断为空，修后明确无法确认解决。按单镜单问题独立保留，不覆盖一组配套变化的拆分采用。
- 26.4 部分核验。夹带镜头、调序、删除、重要取舍均留人工处理，尝试采用返回 409，未增加模型请求。独立有效候选采用未启动下一轮。未覆盖追加文本内隐含的创作改动。

复建采用无 .env 的独立票树、Python 3.12、Node 24.22.1，先在 backend 运行 uv sync --frozen --offline，在 front 运行 pnpm install --offline --frozen-lockfile。

- backend 的 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py -k local_correction -q 修后 1 通过，追加 .venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/architecture/test_execution_boundaries.py -k 'selected or direct or boundaries or adopt_combined' -q 为 43 通过。改动的三份应用文件 pylint 首次 E1135，改为按 DraftShot 校验并忽略原镜头专属字段后 --persistent=no 为 10.00/10。
- 根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --inspect --adopt --correct 使用 37126、38126。首次未找到遗漏输入，修后和补历史后两次通过。授权补声音并复查，设计进度出现候选，正式镜头重读不变，采用后同编号只追加汽笛渐弱。方向请求从 5 次增至 8 次，采用无新增，媒体请求无变化。三处浏览器临时目录已清理，端口释放。pnpm --dir front run typecheck 和改动三份 TSX 的 eslint 通过。
- 自动审批拒绝将本阶段集成分支同步到票分支，理由为可能引入其他会话变更。按主会话安排独立交付，最新集成 5d617d754 非本票祖先。合并代理需复核结构授权与补漏互斥、重新获取契约并复验相交路径。全量 pylint、全量阶段回归、MySQL、媒体正向对照留集成。未验真实语义与费用，未观测用量未知。

### 集成复验

723dd0c4b 合入 5d617d754，沿用 T25 的 _read_and_propose 和结构建议专用 Skill，按局部修正授权选择 plan-shot-correction。保留 T19 的 require_boards 限定，仅普通生成读取前场正式镜头。公开任务接口补验局部修正同时请求结构建议或等待均为 422。仅核对请求互斥，未对所有前场资料组合逐项核验。隔离 workload 重取 /openapi.json，相对集成仅 DirectionRequest 和 ShotReview 变化。临时生成客户端忽略空行无差异。typecheck、三份 TSX 的 ESLint 与三份生产 Python 的 pylint 10.00 通过。

在无 .env 的集成树 backend 使用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py::test_local_correction tests/agent_validation/test_plan_{structure,multi_wait}.py tests/agent_validation/test_plan_draft.py::test_selected_review tests/architecture/test_execution_boundaries.py`。43 过，架构一项失败。T25 抽取共用函数后执行入口仍登记为 generate_draft。核对工具和模型分别保留 _control、llm.tool 及 llm.invoke 后将两项登记移至 _read_and_propose，单跑架构文件 40 过。上述 --inspect --adopt --correct 浏览器复跑通过，审查和修正同一镜头 b36747bf。
