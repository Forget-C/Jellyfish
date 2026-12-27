# 接入前版本与公共适配交接

[第 01 票](../issues/01-entry-baseline.md) · [受理清单](01-inventory.md) · [实测记录](01-replay.md)

以 `84d3d6fc1143af5acc80e284760d294e6f2e1323` 为对照，`git rev-parse HEAD:backend/app` 为 `4a55a663f5cf36a4e53cd6714803c5ae202296b8`。以下为静态核对及上游历史实测，本节没有重新运行模型或将上游结果计入拍摄验收。路径均从仓库根起算。

依据 `.scratch/agent-execution-adapters/evidence/` 的 `47.md:5,155–195`、`integration.md`。第 47 票首验点为 201bdd393，审查修复 f044f5dda 与记录点 4cbf8db2c 的应用树同为 e56b0b812。交接归档 fb355068c 经 e5eeab46c 合入，再经 3762c7f83 修复、85e413443 调整计时测试，最终由本对照点记录。规格发布点 e17041d67、原始测量及修后定向复验须分别保存。上游 47 票共 191/192 条已勾选，余第 10 票首项，精简策略允许普通格式回退及技术重试，拒绝模型结构修复，获准修复分支未进入。

公共适配可复用范围包括资格核对、按实际请求预占、区分确证未发与外发未知、回执保存与结算、依据变化复核和有效部分采用。集成修复覆盖部分用量及明确零、Responses 工具送达、流式工具决定回放、损坏响应结算、压缩重置后迟报和精简接管。原流程负责推进，任务服务写入任务事实。三条路径用绑定范围的宿主回调，尚未直接统一为 ExecutionControl。部分章节用量已入 execution_progress，操作累计、计时和请求状态仍依赖 storyboard_interaction。不可据此推定分镜、卡片及批量整理已接入。人工答复与批准持久化、任意分项依赖恢复及额外委派未由这三例覆盖。

| 历史样本与复验入口 | 可核对的事实 |
| --- | --- |
| A · 43.md，backend 下 python -m tests.agent_validation.simplification_dispatch，另见 receipt、unsent、recovery、takeover 等模块 | 后台精简经实际 API 和 Worker，临界中断与已收答复接管分列，接管专用空白 MySQL |
| B · 44.md，backend 下 python -m pytest --noconftest -qs tests/agent_validation/test_chapter_replay.py | 正式章全章 [0,46)，默认工具查证、诊断修正、局部采用。首交正确与诊断修正分别实收 2、3 笔。缺分类补分析另验 |
| C · 45.md，backend/tests/agent_validation/lab_stream.py | 新会话 stream / weather 两段返回 rainfall，实收 1、事件 4、Task 0。只对照轮次流式结算 |

沿用 S02a 合成资料、Python 3.12、无 .env、独立 HOME、逐例空库、回环提供方，不依赖 Phoenix。详见同目录 final-paths.md、cost.md、final-mysql.md。旧单轮内部读取数未知，多轮旧实验开关样本仅供同目标核对。保留 alembic check 255 的 72 项历史差异、SQLite 写锁、重置与嵌套接管失败、计时初败及后续复验，不合加重叠组或推断整版通过。真实语义、费用、物理断电、多账号和页面布局无此处证明。

## 并行边界与依赖判断

- S08 与 S05a.4 的规格已存在，独立实施头均未合入。以各自共同祖先到两端的 git diff --name-only 取交集。S08 797fd958b（祖先 fdd7249ff）与本点重合 10 路径，涉及章节路由、预算、派发、一次性 Agent、任务读写、Worker、测试基线及前端契约。integration.md 当时只核至 70679c580。S05a.4 3869a3ae7（祖先 3f8944da0）重合 backend/app/services/task_queries.py 和 front/openapi.json。重合仅提示复核。汇合后 11、79 重核正式剧本分流、专业决定、实发额度与重试，55–61、78 重核演员、外貌候选、被替代目标停写和媒体分离，重新生成契约并核对任务重读。二者均无整批前置。
- S02e.3 第 49 票依赖其 18、42。本点仅有 .scratch/agent-execution-chapter-analysis/{spec.md,issues/}，49 三项未勾选，无可签收交接。现有 draft_analysis.py:83 的冻结输入复用、手动对象补查或预置结果均不足。09 另需本批 03，须取得章节 V1 调用条件和可达 V2 归属累计，再用实际划分任务对照完整与缺分类，沿用原任务、操作、执行权、模型许可、时间和检查点，保留最终划分份额，不新取章节 3 次或事实 8 次。重读送达、出处、未决与停因，正式理解不变。10 待 09，分别验证未发、未知、已收待验、已补待划、划分已收待采用五个中断点及改稿撤权。80 因 10 间接受阻，章节侧交接与拍摄实收分列。79 明确排除该专项。本批 49 是确认意见局部修改，可独立推进。
- S02e.5 自验试模、聊天、压缩、嵌套工具与后台受理，inspect_artifact 独立计数仍待核。共用业务受理端由本批核对，实验室调用方和轮次单独记录，不引入其实验分支、服务、库或样本数据。共用代码有变化须固定新版本按影响复验。画布调用方归 .6，同版切换归 .7。

## 余票建议

逐票读取 .scratch/agent-execution-shooting-production/issues/ 的 Blocked by，80 个节点、140 条直接边，无环。以下为假设 01 完成后的最早分层，去除外部受阻链 09 → 10 → 80 后共 76 票。同行无需互等，实际按各票直接前置放行。01 仅直接阻塞 79。优先固定 03、17、30、51、55 的对照，随后分组推进，避免共用预算、任务读写和 Worker 的并行修改互相覆盖。

| 层 | 票号 |
| --- | --- |
| 1 | 02 03 04 06 08 12 13 14 17 27 30 31 34 38 40 41 51 55 56 57 58 61 |
| 2 | 05 07 11 15 18 19 20 28 32 35 36 39 42 43 44 46 59 60 |
| 3 | 16 21 22 25 29 33 37 47 48 52 64 68 78 |
| 4 | 23 24 26 45 49 50 53 63 65 69 71 73 74 76 |
| 5 | 54 62 66 67 70 75 |
| 6 | 72 77 |
| 7 | 79 |

80 待 10、68–74 和 79，按同版 154 个故事、61 个场景分列验证状态，交接多场多任务累计、分镜多步骤待答恢复、终态后卡片意见、一次性文字四组样本。保留 S02c 32、S06a 反例、F637、S06f 27 和 34 及历史 80 等原判。

## 本对照点追加本地回归

工作目录 /private/tmp/jellyfish-s02e4-int/backend，无 .env。先核对 tests/directing/test_store.py:22、test_api.py:80 与各例替身。每组清空继承环境，临时 HOME 与 TMPDIR，默认库及资产夹具使用内存 SQLite，场次测试在 pytest 临时目录新建 SQLite，ASGITransport 进程内请求。资产文件信息由替身提供，模型为合成返回或 MockTransport。未使用业务库、真实模型、网络提供方或媒体生成。以下命令按顺序分别退出 0。PYTHON 指向已有后端开发虚拟环境的 Python 绝对路径。

```sh
d=$(mktemp -d /private/tmp/s02e4-local.XXXXXX) &&
env -i HOME="$d" TMPDIR="$d" PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:///:memory: "$PYTHON" -m pytest --noconftest -p no:cacheprovider -q --tb=short \
 tests/directing/test_scene_objects.py \
 tests/directing/test_storyboard_review.py::test_invalid_model_output_identifies_its_stage \
 tests/directing/test_storyboard_review.py::test_draft_review_preserves_beat_without_converting_card_ids \
 tests/directing/test_storyboard_review.py::test_prompt_writer_resolves_short_identifiers_only_within_this_unit \
 tests/directing/test_participant_scope.py::test_ai_repairs_missing_object_scope_instead_of_inferring_it \
 tests/test_structured_asset_fields.py tests/test_structured_asset_prompts.py \
 tests/directing/test_retired_routes.py::test_retired_targets_rejected \
 tests/directing/test_retired_routes.py::test_public_contract_and_task_registry_keep_new_flow

d=$(mktemp -d /private/tmp/s02e4-local.XXXXXX) &&
env -i HOME="$d" TMPDIR="$d" PATH=/usr/bin:/bin PYTHONDONTWRITEBYTECODE=1 DATABASE_URL=sqlite+aiosqlite:///:memory: "$PYTHON" -m pytest --noconftest -p no:cacheprovider -q --tb=short \
 'tests/directing/test_interactive_storyboard.py::test_interactive_storyboard_answers_resume_the_same_draft[opinion]' \
 tests/directing/test_storyboard_review.py::test_structural_retry_retains_draft_and_does_not_regenerate
```

- 首组 32 passed in 22.80s。对象提取失败保留与来源变化、参与对象缺失修正、分镜诊断和提示词标识作用域、结构化资产字段与提示词、退役目标拒绝及 OpenAPI 和任务注册表。未执行依赖 conftest.client 的旧路由 HTTP 404/405、422 反例。
- 次组 11 passed in 22.15s。普通意见续接原草案 1 例，失败后结构重试、超时、意见冲突及共享范围等 10 例。两组均仅作局部回归。
- **确认卡与失败卡直接解释未验证**。app/services/directing/storyboard_dialogue.py:46–73 要求 feedback_id，且存在意见才会到 interpret_storyboard_feedback。普通 opinion 未提交 feedback_id，结构重试走 /retry，不能证明直接解释的授权重读、发送、计量或幂等。tests/generation_canvas_runtime_browser_server.py:1583–1584 直接替换该构造器，未作实收证据。后续 48–54 需经原卡入口另验。
