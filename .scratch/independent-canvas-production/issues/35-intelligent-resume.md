# 35: 智能工作中断与追加

**What to build:** 规划、编写及审查待答或触限后按原授权恢复，追加和接管不重置累计。（S10a 用户故事 27、46、54、58、152）

**Blocked by:** 17, 33, 34

**Status:** ready-for-agent

**验收边界**　从真实浏览器走公开入口、隔离 MySQL、实际业务 Agent、适用的 Skill、工具及本地受控提供方。后台用实际 Worker，对照授权、实收、业务回执及重开结果。

**规格对照**　F-10

- [ ] 分别在局部规划、编写和审查待答或触限时重开，能查明具体问题、已完成项、未结范围、剩余额度及可选动作。
- [ ] 通过实际 Worker 中断、接管或重放验证原任务归属、资格、用量与必要预留。已生效步骤不重复执行，外发未知先核实。
- [ ] 分别验证拒绝追加、允许范围内明确追加和超限拒绝，失权或依据变更不得复活原授权。禁止换模、委派或新任务绕过限制。
- [ ] 按实际接入的 S02b、S02c 和已合入 S02e 留证，缺能力的路径明确受阻，纯媒体运行和轮询不消耗文本补查轮次。

## Comments

S10a 部分联验。17 已接确定性局部重排，33 有批量按设计编写与指定卡进入智能编写，34 有只读审查，有限修正仍缺。复用 34 的真实浏览器入口、受控助手实收、公开画布与聊天快照边界。快照可查原请求、累计活动时间和问题，单看快照无法发现重复外发。提供方计数可核实请求次数，不能证明实际 Worker 接管。待答窗口沿用共享工具列表展示已完成调用及本轮剩余秒数，工具完成不代表已采用或已落库。

沿用 34 的隔离环境，每例新起 MySQL 8.0.39 回环临时容器，空库 jellyfish_check_s10a35_ 加随机后缀，独立存储。Node 24 配置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，19328 / 18328 串行运行。node front/tests/shotPrompt.browser.mjs --review --pause 首败在重开创作问题后找不到剩余时间和完成数。实施后一次 page.goto 加载超时，错峰原样复跑通过，画布 2387ac8891095443b64287de5be9bb54。助手读取视频卡后询问是否继续核对敲门声，重开同一问题与原请求，计时暂停且预算不变。明确继续本轮后受控调用由两次变三次，重开保留报告，正文与修订未变，验收及媒体请求各零。前端 tsc --noEmit 和 CanvasAssistant.tsx ESLint 无输出。保留既有 Vite CSS 嵌套及动态导入警告。

F-10 未签收。继续本轮未增加上限，不能当作明确追加。现有助手超出剩余秒数可转新预演轮，assistant.py 的 _finish_budget_question 和 send 续接路径新建轮次并重置预演尝试记录，未证明跨轮授权和用量累计。局部智能规划、编写中断、失权或换依据、触限拒绝、限定追加、换模或委派、实际 Worker 接管和未知外发核实、纯媒体轮询与文本额度隔离均未验。未代签 S02b、S02c、S02e，真实语义、费用、未观测用量及其他主题与窄屏未验证。未修改公开契约或迁移。

node front/tests/shotPrompt.browser.mjs --review --defer 通过，画布 e48f5f38fb4d5a298835d7e54e1c6927。重开待答后明确暂缓，再重开无挂起请求，原请求已收尾，修订不变，受控调用仍为两次。

### S10a 双窗与有限修正补验（bc76aadd6）

沿用上述 19328 / 18328、Node 24、隔离 MySQL 8.0.39，每案新库 jellyfish_check_s10a35proof_随机后缀。复用公开审查、两窗取得编辑权、助手快照和受控实收边界。实际代理请求和 UI 轮次时间均不证明共享操作累计。以下参数接在 node front/tests/shotPrompt.browser.mjs 后。

- --review --rollover --defer，2f72820a2d30526a8f018d0cd17fe9f8。首个受控响应延迟 2.5 秒，估计还需 300 秒，超过剩余 298 秒，未等到零秒。第二窗取得编辑权，原窗只读，原请求与预算不变。明确暂缓，重开已结束，实收仍两次，修订不变。
- --review --rollover 首次用单页上下文开第二窗失败，改用同一显式浏览器上下文。715bacd13b3556f3a07936c9045587bf 首次比较新旧轮 used_seconds 非递减失败，2/300 变为 0/300。按上述命令复现并对照 Review rollover 输出。核对 shared-agent-execution.md 第 91 行及 test_budget_question_preserves_design_and_requires_explicit_continuation，新轮次独立 300 秒，原断言误用轮次时间判断操作累计。改验新旧轮身份、限额、重开及决定重放。f605a5849a725d7895b3af1bfab443ce 同样 2→0，点击开启新轮次后再待答，重开仍为同一后继，重放原决定返回该后继，提供方合计四次，修订不变。
- --once 9d5987ed3af05f35ae09d8307d32a2b2，--correct 5fdcf2ae7daf5014830e1a90fb9b8642。34 有限修正已接入。前者 draft、next 各一次，后者事先明确允许有进展时再修正一次，仅 next 多一次，到两次停止。重开实收仍分别为 6、8 次，原正文未改。此为事前授权，不是触限后追加。
- backend 空环境临时 SQLite，python -m pytest -q tests/test_canvas_assistant_api.py::test_budget_question_preserves_design_and_requires_explicit_continuation tests/test_canvas_assistant_structure_api.py::test_secondary_preview_reports_exhausted_attempts，5 通过。覆盖并发重复决定、冲突答复、异主体拒绝以及结构和布局预演次数耗尽，非生产 MySQL 接管证明。

F-10 仍部分受阻。shared-agent-execution.md 第 75、103、173、235 行要求操作关联共享进展、明确增量和上限，画布助手主循环与预演归 .6。此版本 assistant.py 使用 services.chat.execution_budget；_finish_budget_question 新建预演轮，send 仅 resuming 沿用时间，跨轮清空 attempt_state 与 preview_attempts。公开答复仅 continue/defer，缺操作级增量、原授权累计和上限回执。用上一轮秒数扣新轮会破坏既有每轮 300 秒语义，直接复制停滞记录也不能判定哪些范围获准追加。未改主助手规则。规划、编写、审查经此助手续轮及 34 修正跨轮均不能签收累计，未证明实际文本 Worker 接管、未知外发核实、触限后按量追加或超限拒绝。真实费用、语义和未观测用量未知。
