# 接入前联合版本对照

[第 01 票](../issues/01-entry-baseline.md)以 `3d074dc0d8c5ee0ae4bee955a2e799f1a486ed2a` 为新对照，应用树 `9ad770bad93e178f4a0f0bfaa0e78b35c297e05c`，API 和 Worker 指纹前缀 `1cd45de460dd`。保留 [84d3d6fc1 原测量](01-replay.md)、[旧清单](01-inventory.md)、[原交接](01-version.md)和[五项联合审查](joint-s08-s05a4-s02e3-s02e5.md)。后续对照使用同名样本和交付窗口，不以不同场次、权限或结果互抵。

## 版本及受理增量

- [公共适配 47](../../agent-execution-adapters/evidence/47.md)和[集成修复](../../agent-execution-adapters/evidence/integration.md)中的精简、章节、实验室三条最小路径及原未签第 10 票首项沿用原记录。当前 Task.execution_state 仅 chapter_analysis 且有 execution_progress 时取 chapter，分镜和划分仍读 storyboard_interaction。模型统一发送与任务内预算、检查点不能证明已接入统一 ExecutionControl。
- [章节 49](../../agent-execution-chapter-analysis/evidence/49.md)及[60](../../agent-execution-chapter-analysis/evidence/60.md)已合入。画布原任务可以补分类并继续划分。已用 0、5、6 次的宿主样本仅作 V1 依据。工作台单独的 directing_chapter 仍可直接提交。09、10 需在本批验证完整与部分缺口、最终预留及五个中断点。原文限定修复归章节，旧实验参数已退出。
- [S08 专业调用](../../shooting-plan-professional-design/evidence/70.md)已合入。正式剧本进入 shooting-plans 的 direction-tasks，shooting_direction 任务用 read_direction_scope 获取资料，按专业项手动采用，按方案和修订重读。普通 2 次、120 秒，明确拆分按缺项分配。未据此签收 70.4 或新方案分镜。
- [选角与造型 56](../../casting-and-look-workflow/evidence/56.md)已合入。提取及优化仍经 generation-tasks 下项目或库的 appearance-assistance，使用默认非流式文字模型，text_chat 分别绑定 appearance_text 和 library_appearance_text。任务结果仅作建议。选角和图片任务独立，旧角色照片写口的 409 保留。
- 其余入口沿用原清单作定位。章节、工作台、演员及卡片下列操作均从公开 API 发起。仅 API 有证的操作不作浏览器结论。实验室、画布助手的调用方及真实媒体未进入。

## 重放

使用含本票测试的独立工作树，先核对 `git diff --exit-code 3d074dc0d HEAD -- backend/app`。在 backend 执行，PYTHON 指向已安装开发依赖的 Python 3.12 绝对路径。每组可分别执行，每例由 workload 另建临时 SQLite、合成管理员、项目、API、Worker 及回环 HTTP 提供方。只配置合成 gpt-4o。需开放回环与读取本次子进程 RSS 的权限。

```sh
test ! -e .env && d=$(mktemp -d /private/tmp/jf-e4-baseline.XXXXXX) &&
env -i PATH="$PATH" HOME="$d" TMPDIR="$d" PYTHONDONTWRITEBYTECODE=1 "$PYTHON" -m pytest --noconftest -qs \
  tests/agent_validation/test_shooting_baseline.py \
  tests/agent_validation/test_shooting_card_baseline.py \
  tests/agent_validation/test_shooting_organization_baseline.py \
  tests/agent_validation/test_shooting_comparison.py -k 'baseline or dawn'
```

原回放 13 项通过（含未知样本反例）。补优化前 projects/project/optimize 被样本分类拒绝。补后两组提取、两组优化及三组 dawn 共 7 项通过。首次沙箱绑定回环拒绝，获准后重跑。以下取原样本首次完整重放与新增样本的结果。测量口径、原文与响应沿用[原实测](01-replay.md)，等待含冷启，以重开时刻作上界，失败仅为停止等待。写入按任务 UPDATE，进展为最大交互字节，execution_progress 均为空。RSS 是重读后 Worker / API 快照，非峰值。单次运行且有并发负载，不能判定稳定的时延或内存退化。

| 样本、任务前缀 | HTTP 状态/请求字节 | 全文次数 | 秒 | 写入次数（次/秒） | 进展 B | RSS KiB |
|---|---|---|---:|---:|---:|---|
| draft-gap 6014473e | 200/19592、200/8441、200/8535 | 1、2、1 | 1.888 | 13（6.9） | 2063 | 258816 / 386304 |
| draft-gap 收紧 a3719ebe | 200/19592、200/8441 | 1、2 | 2.204 | 11（5.0） | 1345 | 250272 / 373904 |
| draft c45d5a75 | 200/19592、200/8441 | 1、2 | 1.887 | 11（5.8） | 1485 | 253632 / 373184 |
| draft 收紧 033751fa | 200/19592、200/8441 | 1、2 | 1.891 | 11（5.8） | 1486 | 250752 / 374544 |
| bench ab955175 | 200/5508 | 1 | 1.87 | 6（3.2） | ∅ | 246800 / 372944 |
| bench-gap 8a14aae6 | 200/5508 | 1 | 4.034 | 6（1.5） | ∅ | 248208 / 373280 |
| check 1b36fd69 | 200/4542 | 1 | 2.088 | 6（2.9） | ∅ | 245904 / 373104 |
| projects/project ca51851d | 200/378 | 1 | 2.159 | 6（2.8） | ∅ | 246736 / 371824 |
| library b0b1a711 | 200/378 | 1 | 2.248 | 6（2.7） | ∅ | 245504 / 370448 |
| actor 6da128f8 | 200/2741 | 1 | 2.427 | 6（2.5） | ∅ | 252272 / 373136 |
| actor-fallback 9a6a6997 | 400/2741、200/1653 | 1、1 | 2.178 | 6（2.8） | ∅ | 252320 / 372672 |
| draft-unlocatable a0cac51e | 200/19592、200/8441、200/8508 | 1、2、2 | 2.946 | 13（4.4） | 2042 | 252592 / 375312 |
| projects/project/optimize f6aef96d | 200/357 | 1 | 2.564 | 6（2.3） | ∅ | 246384 / 372832 |
| library/optimize a08310f0 | 200/357 | 1 | 1.88 | 6（3.2） | ∅ | 244864 / 371120 |

画布完整与收紧完整均重开两场，估算输入/输出 25754/286，工具和修正均 0，按请求上限分别余 4、0。首笔分类声明 5 个工具，相比旧记录请求增加 2682 B，未见工具实际执行。遗漏组默认修正 1 次，估算 33651/300，余 3 次，局部处理后院仍重发整章。收紧组无候选、触及 2 次上限。无效摘录仍返回 ValueError。工作台遗漏组重开仅有前厅，任务却成功，保留为业务失败。演员备用组去掉 response_format 后重发描述，任务没有两笔的用量。两组优化重读均为「黑色短发，左眉有疤。」。未以合成模型响应推断真实语义、费用、缓存或实际 Token。

## 原卡意见与工具送达

[工作台样本](../../../backend/tests/agent_validation/test_shooting_card_baseline.py)以「兄弟在店中交谈」手建场次，按 basis 新建交互分镜。两组均从 chat/sessions/storyboard 原任务的 turns/{task_id}/answer 提交「为什么需要调整？」，action 为 opinion。直接解释由 API 请求执行，使用原模型、20 秒超时。回环端核对所见卡片依据和输入，重开读到「核对交谈时的站位。」。同 feedback_id 重放回执相同，换意见 409，未追加实收。普通意见、另起重试均未代替原卡。未证并发、撤权及共享结算。

| 场景 | 任务及 feedback_id | 按序实收 B（全消息中原文次数） | 提交至卡片 / 解释至重开 秒 | 任务写入次数 / 最大交互 B，解释前→重放后 | RSS KiB |
|---|---|---|---|---|---|
| 首笔 400 后失败，读 retry/basis，解释后仍失败 | e19e8dfe，69d26ae7-0e2c-447f-9dc6-5a462ed4be9b | 16954(1)、2878(0) | 3.275 / 0.348 | 9/224 → 10/1113 | 249584 / 374912 |
| 站位矛盾，读问题并提问，解释后仍待答 | faa6d607，53da54e8-8dab-4aea-a502-a2b7f0e10002 | 16954(1)、6048(2)、6493(1)、10291(3)、3118(1) | 3.142 / 0.116 | 17/2090 → 18/2979 | 251136 / 382208 |

失败卡的 question_id 为原任务号。待答卡从 snapshot 获取问题和修订，read_storyboard_issue 公开状态 completed，下一请求实际含工具返回的原文，ask_storyboard_question 后才提交意见。最后一笔均为非流式 200，未改变原任务状态。待答 RSS 仅是答复重读时快照。引入写入统计时曾误缩进，收集报 SyntaxError，修复后含这两项及划分和文字组 17 passed。

## 正式方案受控对照

[工厂场景](../../../backend/tests/agent_validation/test_shooting_factory.py)使用已确认剧本「清晨，工厂空无一人，远处一声汽笛。」。三种策略各自启动，先完成身份准备，其一笔不计入下表。相同美术、摄影与声音目标，工具原回执实际进入提交，拆分时摄影收到前次美术候选。错误地点采用 409，正确采用后重开修订 2，未新增请求。

| 路径、任务 | 请求 / 工具 / 修正 | 估算输入 / 输出 | 重复完整消息 / 答复 | 受理提交至任务回执 ms |
|---|---|---|---|---:|
| combined 16d86b7d | 2 / 1 / 0 | 17987 / 677 | 1 / 0 | 1031 |
| split c7d713de | 6 / 3 / 0 | 21356 / 811 | 5 / 0 | 1177 |
| adaptive c14a3164 | 2 / 1 / 0 | 17987 / 677 | 1 / 0 | 840 |

实收均为 HTTP 200，plan 请求、工具数与回环实收匹配。工具每次查阅的专业范围不同。此表未测存储、RSS、服务计费或未知用量释放。

## 指定成员和全场整理

[两场样本](../../../backend/tests/agent_validation/test_shooting_organization_baseline.py)从原文「红伞落地。蓝帽落地。」创建两场、手工添加道具。全场与只选红伞分别发起 object-organization。先返回空线索，再漏交全部判断。实际手写循环发起 read_organization_scene 读取第二场，补读结果含蓝帽正文，送入下一笔后返回独立判断。两组均为线索 1 笔、整理 3 笔，任务回执 plan 累计 4 笔、工具 1 次、修正 1 轮。蓝帽可读，指定组最终报告仅含红伞。预演前后公开成员相同。重放同提交，无新活动任务，重读原报告、无新增实收。没有测量工具在中断后的恢复。

| 范围、任务 | 实收 B | 蓝帽完整原句次数（全部消息） | 等待秒 | 整理任务写入（次/秒） | 最大交互 B | RSS KiB |
|---|---|---|---:|---:|---:|---|
| 全场 9c56d6aa | 3125、9917、7248、8097 | 1、2、1、3 | 4.009 | 15（3.7） | 2357 | 253600 / 380496 |
| 仅红伞 c7672cf5 | 3125、9918、6654、7504 | 1、2、0、2 | 4.689 | 15（3.2） | 2220 | 254336 / 379600 |

最初遗漏线索回包，随后仍误用流式回包，两组各自失败。改为非流式 JSON 后通过。补重放断言时两例均误期望成功任务留在 organization_tasks，实际该字段只列运行、失败及取消。改查报告 id、原报告和活动列表，2 passed。

## 未签收

仅确认第 01 票第一项。清单未逐项实测创作者浏览器与授权 API 组合，非交互重提、独立场次提取、全链路工具复用、内部重读、所有入口同机制收紧及完整开销仍缺证。未做 MySQL 竞争、应用交付及真实付费验证。79 及其后的 80 保留依赖。历史未验项和其他阶段的结论沿用联合记录。
