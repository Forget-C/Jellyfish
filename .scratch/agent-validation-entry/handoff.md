# S02a 复跑与 S02b 交接

本轮基线 `f549e70d724fb50f082d16a2d57fbe6a2e60b552`，macOS，Python 3.12.7，pytest 9.0.2。以该版本 backend/uv.lock 安装开发依赖，激活环境。在无 backend/.env 的干净检出中从 backend 运行。只用仓库合成材料，不加载共享应用夹具，不需观测服务、凭据、媒体、真实库或模型。受控组须允许回环监听及子进程，每例新建临时 SQLite、本机 API 和提供方，实际 Worker 执行，取消例在启动前结束。无法保证隔离就停止。

## 选择与判读

在 Bash 或 Zsh 依次可预览、全选、仅选契约、仅选受控及证据组。最后三行分别单选正确、复合和重复定位任务。按需执行，子集未选项不计通过。

```sh
python -m pytest --noconftest --collect-only -q tests/agent_validation
python -m pytest --noconftest -vs tests/agent_validation
python -m pytest --noconftest -vs tests/agent_validation/test_{handover,structure,references,coverage,output}.py
python -m pytest --noconftest -vs tests/agent_validation/test_{controlled,rejection,controlled_location,faults,draft}.py
python -m pytest --noconftest -vs 'tests/agent_validation/test_controlled.py::test_formal[first]'
python -m pytest --noconftest -vs 'tests/agent_validation/test_rejection.py::test_structure_rejection[first]'
python -m pytest --noconftest -vs tests/agent_validation/test_controlled_location.py::test_duplicate
```

[入口与样本](../../backend/tests/agent_validation/README.md)中每个文件均可单选。按节点读人工断言、初态、任务编号、终态与首次结果、实收及实发、复核、章节与历史重读断言。只保留合成摘要，不归档原始进程输出。按节点另列新版本、实收差异、首个变化阶段及采用影响，保留此基线。禁止用修改后的答案替换原回执。

整组要求全部节点执行且断言通过。缺关键证据、实收不匹配、中断、跳过、空选、非零退出均不能宣告整组通过。错误关系生效、人工决定被覆盖、复核换输入或虚报步骤均判失败。保留其余独立结论。反例通过仅指复现预期现象。

## V1 无模型实测

34 项直接验证，零提供方请求，无业务任务、写回或同任务复核。各组独立输入可直接复用，坐标从零开始，右端不含。

| 文件与项数 | 人工依据及改变的输入 | 现行契约与差异 |
| --- | --- | --- |
| handover 3 | first 无身份、preset 预置四身份。林渡交给阿旧，眼镜仍属车间外的工程师，阿旧误认后林渡澄清 | 两例四事件通过。wrong_owner 仅改所属为林渡也通过，语义错误仅人工识别 |
| structure 11 | 单加说明、只改关系、两者复合。单验缺源、缺目标、双缺、同端、重名、跨事件 | 全部结构拒绝，未进入定位。无害说明预期报告并排除，未知用途和越权内容须反馈，分级处置尚未实现 |
| references 8 | 两处师傅分别为林渡与阿旧，关门指第二处他 [14,15) | 正确通过，错用 [5,6) 仍通过。重复师傅未指明次数拒绝。确定但空目标拒绝，未知、留白、未关联提及允许，编号不证明身份 |
| coverage 6 | 两处相同镜号分开定位，拍法与时长可共用标题，覆盖只计一次 | complete、shared 通过。重复、遗漏、错序、重叠均结构通过后定位拒绝，首处差异由人工核对 |
| output 6 | 完整、空正文、空集合、错误类型、缺尾、截断 | 仅完整定位四事件。空正文和缺尾不可解析，仅 length 有截断依据。空集合和类型错误均结构拒绝 |

## 受控任务实测

每项按实收合成原文与本次说明对应。除取消外每个被测任务一次请求，未修正。下表时间为任务计时，单位秒，排除环境准备。existing 和草稿各另有一次成功准备任务，未计入被测任务。正式历史均未变。

| 节点、任务前缀与计时 | 人工预期与实发 | 业务回执与实际影响 | 同响应复核或限制 |
| --- | --- | --- | --- |
| formal first 8ac003c9 1.457 / preset 7acb4c44 1.351 | 无身份 / 预置合并，均正常返回合法交接 | 均 succeeded、applied，四事件生效，原文和决定不变 | 公开结果与重读核对，无独立重放 |
| location_control 839e5b55 1.352 | 正常返回四行，应采用 | succeeded、applied | 结构通过，按序覆盖四行 |
| duplicate a683fa5c 1.440 | 另起任务在标题后重复近景、3秒，应拒绝 | failed，无完整或部分结果，理解仍空 | 结构通过，定位拒绝。人工首冲突为 [0,8) 后应接 [9,12)，实际重复 [3,5) 及 [6,8)，后续内部步骤未知 |
| unsaved_draft 95b290ab 1.009 | 正常返回合法交接，仅归草稿 | succeeded，四事件归本次草稿，正式理解仍为工程师留在车间外，合并决定不变 | 核对草稿编号、正文和结果，无独立重放 |
| cancel_before_worker 02cb1aee 0.015 | 取消，零请求 | cancelled，章节不变 | 无候选，未进入校验 |
| provider_error d84b7a11 1.454 | HTTP 400，应无成果 | failed，submission_failed，章节不变 | 无候选，未进入校验 |
| truncated a078d758 1.452 | length 缺右花括号，应拒绝 | failed，directing_output_invalid，章节不变 | 不可解析，结构未检 |
| business_rejection 5736911c 1.347 | stop 空分类，应拒绝 | failed，directing_output_invalid，章节不变 | 可解析，必需集合为空，结构拒绝 |
| structure_rejection first b8f6715e 1.351 / existing 05b976b8 1.005 | 正常结束，附加说明与缺端并存，应拒绝 | 均 failed，directing_output_invalid，无完整或部分结果，新章仍空，已有理解与合并决定保留 | 重建输入与实收相等，实发可解析，Reading 拒绝，依赖它的原文定位未进入 |

复合例段 1 有 references_note。按候选独立核对，段 1 事件 0 的关系 0、1、2 分别缺源、缺目标、双缺，段 3 事件 0 关系 0 缺目标，共两个事件四条问题关系。独立合法答案、仅字段、仅关系及重复定位任务均改变了输入，不能算自动修正。

另有 7 项 evidence_gap 仅用合成记录，回执缺失、任务不符、未完成、章节不可读、无实收、无实发、响应不符均阻止复核。无业务任务，不补足任何缺失证据。

本轮全选 52 项全部通过，71.46 秒，无跳过。11 个被测任务中 4 成功、6 失败、1 取消。用量未知，不换算真实 Token 或费用。

## 后续边界

S02b 可复用上述输入、人工依据和隔离对照。现行一次性路径仅验证预设答案的处理。真实语义、身份发现、查证工具可用性及选择、补查、分批提交、定向修正、局部保留、授权、并发、重试、累计预算、中断恢复、稳定性和返工均待另验，本次不启动。

按[规格](spec.md)保留冻结对照及第 80 票首轮失败。1 个附加字段和 13 个事件的 15 条问题关系导致结构拒绝，另一次离线核对的 33 处重复覆盖不归因于该轮。首轮未提供查证工具。余下两轮和 81～84 仍未验证。合成结果不抵算真实完整分析，真实质量评估须另行确认模型、样本、预算及停机条件，不沿用旧授权。
