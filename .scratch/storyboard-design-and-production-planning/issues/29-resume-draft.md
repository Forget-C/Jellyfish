# 29: 中断后继续有效草案

**What to build:** 从最新有效草案和已解决事项恢复，沿用人工决定、回执与累计消耗。（S09a 用户故事 9、20、22、67、68、70、121）

**Blocked by:** 14, 27, 28

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　B-02、D-07、D-08、H-08

- [ ] 分别在排镜分批、修正后待复查和待人工决定时中断，重开显示最后有效候选、已核对范围和未完成项。
- [ ] 恢复前核对当前资格、依据、有效授权、原回执及剩余额度，未明请求先查明，不重复已成功的工作。
- [ ] 恢复后保留拒绝、暂缓、人工修改及同一问题已消耗次数，从实际缺口继续，独立有效分批结果不丢失。
- [ ] 核对恢复前后实际工具与外发次数，范围扩大或追加消耗另请决定。已完成、等待及停止理由分别可读。

## Comments

起点 635d92495 已含 14 分批、27 追加修正控制、28 配套取舍。d10799eaa 在本人任务结果 metadata 增加可选 draft_checkpoint，例如首镜通过原稿与位置校验后返回 shots 和 remaining [2,3]。只读，不能作为正式结果采用。复用原任务 analysis、回包和额度，不增加模型、工具或数据库迁移。2197dd4d1 在设计进度展示候选和待办。与完整任务结果分开。

- 29.1　分批和修正中断首败均为缺 draft_checkpoint。受控 V2 的清晨工厂 07、灯亮、08 场次在第四次外发前 Worker 退出 81，回读首镜与待细化 2、3。汽笛修正第三次外发前退出，回读候选声音、待复查及已用修正一次。两次均按同一 request_id 重投核对任务号，再启动新 Worker。
- 29.2　复用 verify_direction、预算宿主和已收输入匹配。接管不再外发已收请求，第二批断连反例停在失败且首镜仍可查，正式方案不变。回执未明不自动重发。未另测真实提供方查单、接管期间撤权或耗尽额度的组合。沿用 27 的限次，未扩大授权范围。
- 29.3　排镜接管后 [2,3] 截断，依次只补 [2]、[3]，首镜仍在且共 7 次模型、1 次工具。修正前两次已发，接管仅发独立复查，整组方案累计修正 7 次，采用后邻镜和远镜未改。手改与过期答复复用 28 公开回读，浏览器暂缓刷新可采用、整组拒绝刷新保留人工原稿。
- 29.4　浏览器首败等待待细化超时。修后通知遮住任务历史按钮，改用键盘进入。混排章 7eb61b11、方案 63d613db，第四次文本响应在途时重开，看到首镜与剩余位置，未提前采用，最后方向请求 7 次。修正章 d60eeb7b、方案 8ad1f4dd，复查响应在途刷新可见待复查候选，不可采用。方向请求 8 次，放行后按原追加授权到 11 次，人工暂缓和采用不增加请求。两镜另授权各 3 次，拒绝无新增，媒体无增量。浏览器在途重开与 V2 退出接管分别验证。
- 复建　无项目 .env，独立 SQLite、临时存储、回环提供方。Python 3.12.7，backend 下 uv sync --frozen --offline，运行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py -k "mixed or local_correction"`，2 过 8 未选。两份改动生产模块 pylint --persistent=no 10.00。Node 25.9.0、pnpm 10.34.10，根目录 pnpm --dir front install --offline --frozen-lockfile，`CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs` 分别加 `--mixed` 和 `--inspect --adopt --correct --choices --retry`，37114/38114、37128/38128。pnpm --dir front run typecheck、ShootingProgress.tsx eslint 通过。tests.simplification_baseline.workload(iter([])) 本树隔离 API 的 /openapi.json 与 front/openapi.json 字节一致，写入后 pnpm --dir front run openapi:gen，去掉生成器多出的 952 个尾空行后无差异。
- 前端目录之外四处浏览器临时目录及测试日志已清理，端口释放。全量回归、全量 pylint、隔离 MySQL 接管和视频正向对照留阶段联验，真实语义与费用未验证，未观测用量未知。自动审批拒绝含同步集成分支的组合命令，票树未合入后到集成 tip，待主会话合并复验。

### 集成复验

9476cc2dc 合入 e444d88ff。保留原始勾选状态。无 .env 的集成树 backend 使用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py -k 'mixed or local_correction or paired_corrections'`，3 过 7 未选。上述两条浏览器命令复跑均通过，混排章 41b9e25b、方案 eadb0b41、任务 532f4834，局部修正镜头 7267a79e，配套核对 0380678f、8f219c1f、3b79b1f4。已清理两处浏览器目录。类型检查与 ShootingProgress.tsx 的 ESLint 通过。29.2 接管时撤权与耗尽预算组合及 MySQL 待验。
