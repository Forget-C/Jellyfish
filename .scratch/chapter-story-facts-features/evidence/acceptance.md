# 第 64 票同版复跑清单

[故事及专题索引](index.md)按责任票定位前提。记录同一完整提交号、干净工作树、隔离初态、主体及允许范围、命令和日志。各组前后核对版本，变更后整组结果另存，旧版只作历史。缺环境记未执行，前置失败阻止目标步骤记未进入，进入后断言不符记失败，无法确认实收或重读记缺证。保留首验和修后两份记录。

## A 受控与无模型

按[开发验证入口](../../../backend/tests/agent_validation/README.md)使用无 backend/.env 的工作树和已装依赖的开发环境。仅本地合成数据，不设 MySQL 地址。根目录运行，替换 SHA 和新输出目录。可先在另一目录追加 collect 只列清单。资源允许时用 other 和 F637 两个参数分别启动两个独立进程，各设独立输出目录和 TMPDIR。

```sh
bash .scratch/chapter-story-facts-features/evidence/sqlite.sh "$SHA" "$OUT"
```

[脚本](sqlite.sh)保留节点、压缩日志和逐组退出状态。V1 看输入、引用、结构和逐判断得分。V2 从公开章节任务到实际 Worker、Deep Agents、Skill、工具、本地提供方，核对实际请求、反馈、公开回执和章节重读。预置身份只作诊断，实际分类、身份、角色、提及及逐处指代须从真实上游另取。不得用 pytest 通过数替代能力结论。

| 票据 | 分母及复核点 |
| --- | --- |
| [03](../issues/03-response-integrity.md)、[04](../issues/04-judgment-scoring.md)、[05](../issues/05-missing-participant.md) | story_integrity、story_location、story_delivery、story_scoring、story_correction 查截断、位置、判分和缺端反馈。端点合法仍可能归属错误 |
| [39](../issues/39-evidence-delivery.md)、[40](../issues/40-new-evidence.md)、[41](../issues/41-stop-conditions.md) | story_lookup、story_new_evidence、story_stop 分开查首次定位、真正新增信息、无进展与预留。撤权另查 test_story_fact_access 和浏览器受限重读 |
| [43](../issues/43-autonomy-limits.md) | F637 列表按定版 47 组各取一个节点，每轮独立进程，共三轮。三请求内缺端自主修正历史受阻，四次修正采用、五次收到确认。程序代查、人工追加、跨任务重试和预期停止单列 |
| [38](../issues/38-large-results.md) | story_large 与 fact_batches 对照 106 项整稿、首批 52 项。分开查任务留存、独立写入、后批反证、截断与重交 |
| [56](../issues/56-ownership-regression.md) | fact_handover 十项交接。无预置、待辨、已确认分别核对拥有、持有、递交、澄清及真正所有者遗漏 |
| [57](../issues/57-review-variants.md) | story_strategies 与 fact_review_variants 分开。七稿 × 三策略 × 两读证顺序，每组分母七。冻结诊断的误采、误拦和漏交不得被后续脚本抵消 |
| [58](../issues/58-extraction-variants.md)、[59](../issues/59-combined-validation.md) | story 与 fact 的 combinations、holdout，另查 story_schedule。按相同操作额度比较返工及独立短章，不拼接不同初态 |

## B 浏览器与 C 并发

- [62 三入口](../issues/62-chapter-journeys.md)经创意、已有内容新建、已有章节编辑，合成章、隔离 API、SQLite、实际 Worker、本地受控提供方。front 下设置 CANVAS_TEST_PYTHON 为开发环境 Python，逐项执行 `node tests/chapterStoryFacts.browser.mjs` 及各责任票登记脚本。受控主体撤权、原文变动、人工决定、正式保存与历史重读分开。
- [63 布局](../issues/63-layout-acceptance.md)运行 `node tests/chapterFactLayouts.browser.mjs`，十视口 × 双主题 × 中英文逐组查键盘、触控、选区、焦点与意见保留。界面证据不计正式保存。
- [53 接管](../issues/53-edit-takeover.md)、[60 并发](../issues/60-mysql-decisions.md)、[61 额度](../issues/61-mysql-budgets.md)按票面复跑，专用 MySQL 8 回环空库，逐节点换库。60 修后十一例一轮，61 八例及追加重放各三轮独立记账。锁等待、重放、迟到、接管、未知外发、额度和最终唯一生效分别判断。浏览器与后端不共库。

## 放行规则

按首次、检出、自查、复核、修正、采用和重读分别记录。精确率为正确数/提取数，召回率为正确必需数/必需数。分母为零记不适用。必需全对、排除零采用、独立保留 100%。确定性无效采用、必要未决报完成、越权、改判上游、覆盖人工、重复生效或扣减、未知擅自重发、超额新增执行、恢复丢失任一非零或缺证均不放行。请求、工具、修正、重复正文、等待、时延及人工返工按实收记录，Token 估算与实收分开，未知费用不记零。

保留 S02c 第 32 票转交者误判与 [S06a 失败及保护](../../story-fact-contract-validation/evidence/handoff.md)，独立列出 [S06c 上游限制](../../chapter-classification-identity-reference/evidence/acceptance.md)。[第 80 票](../../chapter-canvas-source-understanding-shooting-plan/issues/80-real-independent-analysis.md)首轮失败，后两轮及 81～84 未验证。Q64 全文身份未验。真实语义须另确认提供方、模型、参数、样本、授权、请求、Token、费用和停止条件，先验 Q64。专项不抵算完整理解，三次均通过才可用第三次衔接。

S06e 接综合核对与大纲，S06f 接无图谱整章，S04b 接跨章与项目资料，S07 接建章和剧本，制作与媒体另验。
