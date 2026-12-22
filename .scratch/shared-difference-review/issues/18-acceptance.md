# 18: 独立复验与下游交接

**What to build:** 维护者能分别复验原文修复、对象重提、公共交互和布局，判断哪些能力已经可供 S06 与 S10a 复用，哪些仍待验证。（S03 用户故事 12、17、20、21、22、27、28、32、35、37、39、43、45、46、47、48、49、50、51、52）

**Blocked by:** 08、09、13、15、16、17

**Status:** ready-for-agent

- [x] 从干净的隔离初态说明两条真实浏览器路径的复跑条件。使用合成文本、公开接口、隔离后端与数据库、实际 Worker、本地受控提供方和隔离资源。复用同条件下有效的分项证据，对缺失、变更或互相影响的组合补验。
- [x] 复核原文修复的完整对照、整稿应用与正式保存差别、依据过期及重查失败。复核对象重提的成员对应、字段组合、共同生效、改回原值、接管与换批。两条路径均核实提交失败、回执未知与重开恢复。
- [x] 按操作前、试选或应用后、正式提交后、重开后分列预览和实际生效结果。用公开回执、回读及必要的受控提供方实收确认保护条件确实发生，无重复生效、越权改写或查看与试选引发的额外生成。
- [x] 单列只读、列表与结构、资源引用、批量限制、联动选择和三方对照的公共交互补验。单列 40 种布局与实际键盘、触控结果。组件输出、截图或拦截业务响应的用例不能替代实际写入证据。
- [x] 核对 S03 全部 52 条用户故事和 F147-A～K 的去向。明确公共展示、选择和反馈的可复用范围，以及业务仍须负责的对应关系、最小采用范围、保存、并发、影响、授权与撤销。关键证据缺失时按项标为未验证。
- [x] 向 S06 和 S10a 列出可接入能力、已知限制和复验条件。保持 S03 独立验收，不以其他阶段实施或观测服务为前置，不启动下游改造、真实调用、部署或数据清理，不改动历史进度。

## Comments

### 复验结论与复跑

本票勾选表示复核和交接完成。基于 9bfcf07c6 核对 01～17 的记录、浏览器脚本断言与 17 的布局产物，复用各票 Chrome 分项运行，未重复启动服务。16 已组合验证提交恢复，15 同步 16 后验证接管，17 同步后重跑对象布局、正式提交和后台到达。原文未受该编辑权变更影响。

**03 第 3 项仍未满足，待规划。** 保留未选段落改写拒绝策略。sourceComparison 加 `--outside` 后，提供方在「她沉默。」处越界修改，检查与修复各实收一次，任务失败，正式原文不变。公开错误仅见 ValueError，具体拒绝原因见 03 的 Worker 测试。组件可独立显示并突出「她开口。」，真实业务没有可供展示的被拒稿。故事 32 的有效稿完整对照已验证，越界稿可见性不能结案。

从已安装锁定依赖的工作树根执行，使用本机 Chrome、空闲脚本端口、无外部配置的测试环境。每次新建目录和浏览器上下文，串行运行（sourceAdoption 和 generationComparison 共用 4916/8916）。browser-runtime 启动 Vite、独立后端、SQLite、媒体目录及库内任务队列，实际 TaskWorker 对接本地受控提供方。仅用脚本合成输入，业务经公开 API 建立及回读，runtime-controls 只用于控制和核对提供方。

```sh
run_difference_case() {
  local name="$1" output
  shift
  output=$(mktemp -d) || return 1
  echo "$output"
  env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
    CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" \
    JELLYFISH_BROWSER_OUTPUT="$output" PLAYWRIGHT_CHANNEL=chrome \
    node "front/tests/$name.browser.mjs" "$@"
}
run_difference_case sourceComparison
run_difference_case sourceComparison --outside
run_difference_case sourceAdoption
run_difference_case sourceStale
for test in storyboardUpdateLocation storyboardSemanticReextract storyboardPendingMatch storyboardGroupConfirmation chapterObjectDescription storyboardAppearanceUpdate storyboardAppearanceDescription storyboardReviewArrival
do
  run_difference_case "$test"
done
for test in generationComparison listComparison resourceComparison linkedComparison batchComparison
do
  run_difference_case "$test"
done
run_difference_case sourceComparison --layouts
run_difference_case chapterObjectDescription --layouts
```

逐项核查退出结果。服务停止后仅清理对应输出目录的 vite-cache，保留日志、数据库、媒体和截图。

### 公开回执与生效范围

| 路径 | 操作前 | 试选或应用后 | 正式提交后 | 重开后 |
| --- | --- | --- | --- | --- |
| 原文 01、03、04、09、16 | 原文含重复对白、空段、长段。实收仅选中矛盾与已说明意图的歧义 | 核对任务依据和完整增删改，往返保留意见。关闭仍可查，放弃须重新生成。应用仅替换整稿草稿，章节 GET 未变 | 续改后保存，解释独立保留。已有章检查一次修复两次，新章各一次，与五次实收相符 | 提交前可恢复编辑稿，成功后为续改稿。新章到创建操作才生效 |
| 成员与字段 02、05、10、11、16 | 同名、同段多形象按成员核对。仅出处变更、遗漏、新发现和待匹配分开。取消或失败仍用原批 | 本场和全场可保留名采用描述、自定义切换恢复。空名或缺形象决定阻止提交。普通确认跳过更新，批量只新增小吴 | 全保留结束提示，乙组手写值进入分镜实收，甲组及原参考不变 | 不重复提示已处理批次。未成功且放弃输入时仍有建议 |
| 影响与并发 10、14、15 | 场景 0、1 有成果，2 等授权，3 未选 | 改回原描述撤去影响。取消或全部保留不动成果。接管关闭旧确认，旧窗口、授权范围改变、换批旧任务分别 409 | 重新决定，林渡换老年形象与描述「回头」共同生效，仅 0 旧成果与 2 等待授权退出，提供方调用列表不变 | 两窗回读一致，1 成果、3、共享描述和参考保留，同名新批不继承手写值 |

- 09 在正文或意见变化后限制旧稿，重查取消无请求，失败仍可查旧报告和意见。第二窗 PATCH 保存后核对迟到结果与正式值，未验证跨窗自动同步。
- 16 两路分别改参数触发真实 422，输入保留、正式值未变。原文延迟并丢成功响应，重复 Enter，首次核实断开，再按原请求 ID 查得成功，仅两次 PATCH（422、200）。对象本场断网先保持未知，恢复查得未生效。全场丢成功响应后查得下一修订，原样请求取得已有回执，仅增一次修订。未验证跨多次修订后的回执过期。

### 公共交互与布局

- 01、03、07 只读可定位，区分清空、未变、无资料和失败。同名重排、增删、拆合及未对应按业务分组显示。08 同名灯塔预览宽度分别 120、160，退出恢复焦点，解除和不可用可辨，全程仅 GET。
- 12、13 筛选隐藏关联项仍交回说话人与对白，场地独立。批量显示排除范围，取消无回调，必选与只读不被默认采用。06 三方来源、缺依据、迟到与失效分别核对，不自动合并。上述回调仅证明组件交互。
- 17 逐一比对 /private/tmp/d17.LFUtnH 和 /private/tmp/d17.OheuZg 的 layouts.log 与非空截图。17 所列十种视口 × mist/solid × zh-CN/en-US，原文和对象各 40 个不同组合，均齐全。实际操作依据 17 的浏览器断言。原文 683、767 宽触控应用，375、768 宽键盘应用，低高度可达末项。对象触控往返，跨 767/768 保留光标，筛选后键盘找回输入，后台重排保留阅读坐标。触控为 Chrome 模拟，未验真机。

### 需求索引与下游边界

| [故事](../spec.md) | 证据票 | [F147](../../../docs/development/design/chapter-agent-workflow.md) |
| --- | --- | --- |
| 1～6、12 | 01、03、06、17 | A、B、D |
| 7～11 | 05、07、08 | B、C |
| 13～22 | 04、05、10、12～14、16 | C、D、F、H |
| 23～30 | 01、05、06、11～13、17 | A、D、E |
| 31～37 | 01、03、04、09、16，32 例外见上 | B、G、H、J、K |
| 38～46 | 02、05、10、11、14、15 | C、F、H、I、K |
| 47～52 | 06、09、11、15、16 | G、H、I、J |

公共层可复用展示、定位、筛选、选择、自定义、组合预览和提交反馈。业务提供稳定对应、最小采用单元、联动与批量资格，负责人工保护、校验、并发、影响、授权、实际保存和撤销。沿用各自草稿、任务及回执。

- S06 可接长文、三方只读与生成建议核对。接入时用真实章节入口复验依据变化、解释独立、整稿应用与保存恢复。不能承诺查看被拒稿。
- S10a 可接结构、资源预览和关联选择。接入时以画布自身权限、目标身份和修订复验资源失效、共同提交、接管、回执未知与撤销。资源绑定权限及多成员全场批量写入未在此验证。
- S03 独立复核，不依赖下游或观测服务。未实施下游、调用真实模型、部署、清理业务数据或改写历史进度。

- 追加回归发现 browserManifest.test.mjs 拒绝未登记脚本。将 11 个新增脚本加入 workbench，按实际端口更新 chapterObjectDescription。清单检查通过（309 项），all 和 workbench 各包含这 12 项一次。Node 24.22.1 下 pnpm --dir front run test:unit 通过。特殊参数 --outside 和 --layouts 仍按上文单独复跑。

- 审查补验：LinkedComparison 交回 intent（submit 或 batch）、targets（完整决定组 ID）和 decisions（组内全部项的 ID 与值）。业务允许 custom 时可编辑整组，默认取新项值。业务传入 processing 锁定决定、试选和提交，用 feedback 显示进度或失败，失败保留输入。新一轮核对更换 key。仅验证公开交互和回调，业务仍负责校验、保存和回执核实。
- Chrome 复跑 linked、batch、generation、list、resource 五个 Comparison 脚本通过。list 首次 Tab 焦点断言失败，日志显示同时修改 CrossSceneObjects.tsx 触发 Vite 整页刷新，停止改动后原样连续复跑三轮通过。resource 在导航前监听写请求。03 第三项仍待规划。
- 影响确认迁移至具名选项后，storyboardImpact、chapterObjectDescription、storyboardAppearanceDescription、storyboardGroupConfirmation 的 Chrome 回归通过。Node 24.22.1 下 typecheck 和 test:unit 通过。
