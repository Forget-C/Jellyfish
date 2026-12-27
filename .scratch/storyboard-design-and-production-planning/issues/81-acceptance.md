# 81: 同版验收与历史结论

**What to build:** 逐项核对 130 条故事、76 个场景、40 组布局与全部前置票，保留原失败和待验状态。（S09a 用户故事 120、128、129、130）

**Blocked by:** 41, 70, 71, 72, 73, 74, 75, 76, 77, 78, 80

**Status:** ready-for-agent

**验收边界**　汇总同一目标版本前 80 票的有效证据。按已有业务入口定向复核缺口，保持各阶段原始结论和分母，不追加真实模型或媒体调用。

**规格对照**　J-01、J-02、J-03、J-04

- [ ] 按同一目标版本逐票回查前 80 票，覆盖 130 条用户故事和 76 个编号场景，逐条件列预期、实际、依据、最早偏离、修复和复验，缺证与未进入单列。
- [ ] 核对十种视口双主题双语言的四十组真实操作、两种编写对照、生成与审查及修正分项结果、独立有效成果全部保留和各段视频请求为零的证据。
- [ ] 分别报告 V1、受控 V2、真实浏览器、隔离 MySQL、S08 实际上游与 S05b 双来源。41 缺证时保留待联验，不宣称全部通过，不用受控结果判定真实语义。
- [ ] 保留 S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮和第 81～84 票未验证等原记录与分母。实际交付、媒体实收和历史释放移交各自阶段。
- [ ] 只复用条件相同且未受变更影响的证据，区分通过、部分通过、失败、受阻、未执行、未进入、缺证、待联验与未验证。保留最少合成证据，不含密钥、私有链接、真实项目内容或模型内部推理。

## Comments

### 06fbcc431 可证范围汇总

1. 部分通过。[逐项清单](../81-evidence.md)按本次集成树固定 80 票原记录、325 项条件（含本票五项）、168 条边、130 故事、76 场景。首次核对只计空框会漏掉 28 的四项，复核两种框共 320 + 5。按原票版本查阅，未取得同一目标版本全部业务回放，缺证不转通过。
2. 部分通过。J-01 两版各二十组，断点八组另补，未执行同版全矩阵，真机未验。J-02 见 30、61，J-03 见 79，保留、文本与视频分别计数。受控漏报、误报、未修复和新阻断保留。未见每一票每段独立视频计数，不用正控推断未测段。
3. 待联验。41 的直接前置 40 已有手工样本。核对 S05b 60、61，候选建档与跨项目副本仍缺真实选定链路，0/2，未进入双来源运行时核对。独立专项见清单，不能签收全部。
4. 通过记录核对。原记录不变。S02c 第 32 票、F637、Q64、S06 各专项、历史第 80 票首轮失败及后两轮、第 81～84 票未验证均保留原始版本和分母。本期 80 的重开样本不替代历史结果。实际写入交 S09b，画布接收交 S10a，实际制作与实收交 S10b，保护和释放交 S12b。
5. 通过记录核对。仅索引合成证据，未扩大原样本。未修改产品、共享接口、迁移、测试或原验收框。无新增业务测试边界，无运行时首败或修复。仅按原票复核记录，未另跑全量，无本票进程、库或临时存储，保留票树。

从仓库根目录复核原票与清单计数、链接和条件（Python 3.13.5 通过）。此命令仅核对文档，不执行浏览器或业务测试。

```sh
python3 - <<'PY'
from pathlib import Path
from itertools import product
import re

root = Path('.scratch/storyboard-design-and-production-planning')
report = (root / '81-evidence.md').read_text()
spec = (root / 'spec.md').read_text()
for path, line in re.findall(r'\(([^()]+?\.md)#L(\d+)\)', report):
    assert (root / path).read_text().splitlines()[int(line)-1].strip()
edges = 0
for ticket in sorted((root / 'issues').glob('[0-9][0-9]-*.md')):
    n = ticket.name[:2]
    body = ticket.read_text().split('## Comments')[0]
    deps = re.findall(r'\d+', re.search(r'Blocked by:\*\* (.*)', body)[1])
    heading = report.split(f'### {n} ')[1].splitlines()[0]
    assert deps == re.findall(r'#t(\d+)', heading)
    edges += len(deps)
    for j, expected in enumerate(re.findall(r'^- \[.\] (.+)', body, re.M), 1):
        row = report.split(f'| [{n}.{j}](')[1].splitlines()[0]
        assert expected in row and '[L' in row
assert edges == 168 and len(re.findall(r'^\| \[\d\d\.\d\]', report, re.M)) == 325
assert set(map(int,re.findall(r'^\| \[(\d+)\]\(spec', report,re.M))) == set(range(1,131))
cases = set(re.findall(r'^\| ([A-J]-\d+) ', spec,re.M))
assert len(cases) == 76 and cases == set(re.findall(r'^\| \[([A-J]-\d+)\]',report,re.M))
sizes = re.findall(r'^\| (\d+)×(\d+) ', spec,re.M)
layouts = {'-'.join([w,h,l,t]) for (w,h),l,t in product(sizes,['zh-CN','en-US'],['mist','solid'])}
assert len(layouts) == 40 and layouts == set(re.findall(r'^\| (\d+-\d+-\S+) ',report,re.M))
PY
```

### 75775e94b 双线审查修复补验

ee84086f1、60ff4c77c 仅补以下证据。沿用 11、12、15、21、27、69 已确认边界。公开 API 与受控 V2 可见任务、实际外发、恢复和正式记录，浏览器与独立 GET 可证本窗修改、落库与重开。不能从界面推断模型实际行为，也不能据此证明真实语义、费用、未观测用量或跨库竞态。保留全部历史状态、失败和分母，不据此重签 130 条故事、76 个场景、40 组布局或跨阶段条件。

- 11、15。普通草案单次建议首败 422。复用可省略的 DirectionRequest.suggestion，如 storyboard=true、target=mill、suggestion=保留停顿。生成工具实收与中断恢复各批次相同，重放同一任务，重读正式方案不变。超长或混入主动审查仍拒绝。浏览器 --direct 首次在新建前读取 plan.id 失败，修后限定重放钩子，真实提交携带单次建议，任务 f397ee4c。隔离 API 返回的 OpenAPI 字节一致，生成客户端仅 970 处额外空行已剔除，无迁移。
- 12、21。无前场等待或承接依赖时，后场首次审查实收缺 neighbors。修后前场收尾“微光”进入独立审查，生成反馈无该文字，冲突定位后场开头，重读无写入。按纳入场次的剧本顺序取前场尾镜和后场首镜，剔除调度图片引用，跨场共用镜受限时报告未覆盖。仅实测前场样本，后场方向及跨场共用镜分支未独立构样。
- 27。无关原词“清晨”首败累计 17 次而非 16 次，标点扩写“汽笛。”首败 23 次而非 22 次。修后编造、无关、复述和标点均只发三次，包含“汽笛”与新细节的本镜原句“远处一声汽笛”可在授权内再修，重复候选五次停止。新增独立请求后首次沿用旧累计断言得 9 而非 7，最终三个新增反例合计 10 次修正，重启不重复扣取。相关性和新颖性按连续两字原词与新增字对核对，不能验证语义等价或同义改写。
- 69。保留历史“保存方案”按钮禁用，先监听对应 PUT 后操作，原窗移出与勾回、暂扣移出回执并立即勾回、退回列表重开后勾回分别核对。独立 GET 验证空范围、恢复顺序、镜头、图片位置、视频位置、正文均符合预期，方案 abbe1d4f 修订 20。未复现数据丢失，未改自动保存逻辑，未实测独立画布或配对交付。
- 规范。补等待调度和自动修正注释。发声者署名共用正式参与顺序，正文核对及修正按已授权位置索引，DirectionScope 在分派前检查模式与必需依据，保持既有快照格式。原 prompt_review 独立调用被执行边界拒绝，改与分镜共用一个受控复查入口，调用清单一换一。修复 ShotDesigns 宽松比较、三个模型提示及三个正文标签英文，登记七个新浏览器脚本。初补翻译后三个标签仍为硬编码，改用界面翻译后通过。未改检查规则、存量基线或豁免列表。

重建使用无 backend/.env、front/.env 的独立工作树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。后端用 uv sync --offline --frozen，前端用 pnpm --dir front install --offline --frozen-lockfile。实跑复用本阶段同锁依赖。使用空环境、临时 HOME 和 TMPDIR，DATABASE_URL 指向临时 SQLite，AWS_EC2_METADATA_DISABLED=true。浏览器另设 PLAYWRIGHT_BROWSERS_PATH 为本机 Chromium 缓存，确认 37215/38215、37169/38169 空闲。从根目录执行以下专项。OpenAPI 由 backend/tests/simplification_baseline.py 的 workload(Replies(), provider_handler=observe) 隔离客户端 GET /openapi.json，写完 front/openapi.json 后执行 pnpm --dir front run openapi:gen。未访问 8000。

```sh
(cd backend && python -m pytest --noconftest -q -rs --tb=short tests/agent_validation/test_plan_{wait,staging,structure,draft}.py)
(cd backend && python -m pytest --noconftest -q -rs --tb=short tests/agent_validation/test_plan_{constraints,timing,multi_wait}.py 'tests/agent_validation/test_plan_draft.py::test_plan_draft[direct]' tests/architecture/test_execution_boundaries.py)
(cd backend && uv run --offline --frozen --no-sync pylint app)
pnpm --dir front run typecheck
pnpm --dir front run lint:check
node --test front/tests/{browserManifest,localeResources}.test.mjs
CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --direct
CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --exit-plan
```

以上两组后端专项分别 15 过、50 过，含重叠的直接生成用例，不合计。第一组运行期间加严标点与邻镜投影，最终标点反例另跑 test_local_correction 通过，最终投影由第二组复验。全 app Pylint 及最后七个受影响模块复验均 10.00/10。前端 typecheck 通过，lint 既有 14 项、新增零项。英文与清单 8 过，两个浏览器专项通过。四端口释放，仅清理本次临时目录和依赖链接，保留本阶段共享依赖、分支和工作树。全量回归及隔离 MySQL 同版结果由集成线另记。

### 136b89d6b 布局及第 79 票同版补验，e1e9e146b 复审修复

- 81.2、81.3。干净的 136b89d6b 使用上节同一隔离环境和 77、78、79 原命令，宽窄各 20 组通过，修订均 12 → 72，每组 3 次保存及独立读取。核对 284 张截图尺寸，含 767 宽恢复输入 4 张。未测真机键盘。独立正控捕获一次 /ent/v2/text2video，受控拒绝，退出时 Vite 报构建取消，计数断言通过。整镜方案 8d51055c 修订 3。S08 车间完整章 5e700093 方案 1cef9185 修订 10 → 13，受限章 e823dec3 方案 a8275320 修订 9 → 12。原口径应留/实留分别 9/9、8/8，第六项受限声音仍缺。夜景章 2ec9f16f 方案 e2ec4269 修订 11 → 14。车间两稿与夜景各自累计视频提交零，夜景编写 4、审查 4、修正含复查 3 次受控文本，画布及媒体无增量。逐组补充记录 /private/tmp/s09a-final-layouts.md，截图 /private/tmp/s09a-final-layouts/screenshots，按原命令可重建。
- 27 复审。沿用公开 API、Worker、受控 V2 与浏览器边界，未证明真实语义、费用和未观测用量。将“汽笛。清晨。”原文作为一份依据，遗漏汽笛只补响声，首败累计 26 次而非 25 次。e1e9e146b 要求正式原文中与遗漏原词紧邻的明确数量尚未在问题及候选中引用，其他不能据此核实的语义交人判断，仍允许独立实质进展。跨句反例修后三次即停，含“远处一声汽笛”的数量正例仍可再修。增加反例后该用例累计修正为 11。未改历史分母。
- 后端 python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py::test_local_correction 通过，uv run --offline --frozen --no-sync pylint app 得 10.00/10。按 27 原命令运行 planDraft.browser.mjs --inspect --adopt --correct --retry，镜头 e05c794b 采用后仍为 11 次请求。复跑 79 的 planShot.browser.mjs --night-journey，章 2ce82792 方案 ef8bf6de，修订 11 → 14，11 次受控文本、视频提交零。该样本走正文修正，单镜修正由前述独立路径验证。其余布局与上游手写样本未进入单镜补漏，此处仅记录在 136b89d6b 的实测。不扩大历史验收。无迁移或公开接口变更。16 个端口已释放，清理本次临时库、日志、样本缓存与依赖链接，保留截图和修复树。
