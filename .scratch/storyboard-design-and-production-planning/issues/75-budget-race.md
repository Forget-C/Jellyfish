# 75: 多场争用额度与 Worker 接管

**What to build:** 多场并行、中断和接管后累计预算及修正次数不重置，保留必要复查余量。（S09a 用户故事 20、67、70、120、124）

**Blocked by:** 19, 29, 60

**Status:** ready-for-agent

**验收边界**　经真实业务入口和公开接口配隔离 MySQL 复现交错。任务沿用实际 Worker 与本地受控提供方，核对各方回执、受控端实收及独立重读，不调用真实模型或媒体。

**规格对照**　D-07、I-07

- [ ] 多场同时争用有限剩余额度，分批、委派、重试、分镜与正文修正及必要复查共同受原总额和适用分项限制。
- [ ] 中断后由另一 Worker 接管，只允许一个推进方，核实检查点、已用次数、待核实请求及余额，不重跑已成功工作。
- [ ] 对照调用实收、工具回执及停止原因，修正次数不重置，预留必要检查余量，额度不足不超发，模型容量不充当授权。
- [ ] 未知用量或费用单列，追加须重新授权。触限、停滞或人工取舍后可重读独立有效结果，不追加结束确认。

## Comments

### 75 专项验证

依据故事 20、67、70、120、124 和 D-07、I-07。19 的双前场必须手动继续，本次用两个独立后场各等同一前场。复用 29 的分组、检查点和局部补漏、60 的独立正文复核。边界为公开方案、任务回执、隔离 MySQL 双 Worker 和受控提供方实收，独立读取正式稿。浏览器另核对批量编写与重试编号。实收能发现多发、漏发和重复计次，不能判断真实模型效果或外部账单。

公开契约 0a056637e 增加可选 DirectionRequest.storyboard_operation_id，例如正文批量任务传相同 UUID，request_id 各自独立。省略保持单独授权。发起人、章节和方案限定编号，允许保存另一位置后按原编号重试，不按并发时间猜测操作。使用共享 operation_root，原任务即便终结仍为同批次核算。无迁移。b8c868460 后同步 e1c7f27e1，隔离 API 重取规范消解单行冲突，对比集成树仅新增此字段，生成客户端去除额外尾空行。

- 75.1 部分。首次两场交错，串行答复队列收到另一场的工具请求，响应格式错误并产生未知回执。显式编号初次 422，加入契约但未绑定时仍发生格式错误。修后 test_plan_competition 仅一场实发 3 次、工具 1 次，另场在首发前被拒，首次错误期望拒绝方有用量明细，实为 null。总限 4，剩余 1 不足再开一轮，换请求号仍无实收，另授权完成 3 次。独立读累计 6，与合成身份请求另计。未分别耗尽时间、上下文、输入输出、工具与委派分项。
- 75.2 通过所列交错。test_mixed_action_batches 在 call-4 中断后取回首镜与待做 [2,3]，截断只续 [2]、[3]，累计 7 次请求、1 次工具。test_local_correction 在 call-3 退出，检查点含补声与 1 次修正，两个候选 Worker 接管只实发一次独立复查，方案累计修正 7。首次后续提交 409，空库复跑通过，未认定根因，后续长链按现有 editor 接口续本窗口。未知外发沿用 72，未联验全部接管与撤权组合。
- 75.3 同批换请求号和补声描述首次仍 200，修后 409。操作根锁保护查阅后的提交、已知细化分组及独立复查请求数，逐次外发仍核对实际输入输出。模型容量沿用已有约束。未验证动态增加细化组时所有余量组合、未验证真实语义同义识别。
- 75.4 浏览器观察初次变量作用域错误，修正观察后 5 项请求皆缺编号。修后两项同批编写、同一位置三次重试沿用同一非空编号，规则位置本地生成，合并复跑章 62aa99b9、方案 07e86ce5，独立窗口重读修订 13。未观测用量未知，真实费用、提供方事后查账未验。留阶段全量回归与视频正向对照。

复建使用无项目 .env 票树，backend 下 uv sync --offline --frozen。回环 127.0.0.1:39175 启动隔离 MySQL 8.0.39 容器，逐项创建独立空库 jellyfish_check_s09a75 加不同后缀，设 JELLYFISH_TEST_MYSQL_URL=mysql+aiomysql://用户:合成口令@127.0.0.1:39175/库名。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/ 后接 test_plan_competition.py、test_plan_draft.py -k local_correction、test_plan_draft.py -k mixed_action_batches 各一过。受控 workload 自动隔离端口、存储和提供方。五个改动生产模块 .venv/bin/python -m pylint --persistent=no 10.00。根目录 pnpm --dir front install --offline --frozen-lockfile，使用 tests.simplification_baseline.workload(iter([])) 获取 /openapi.json 完整写入 front/openapi.json 再 pnpm --dir front run openapi:gen。pnpm --dir front run typecheck 通过，改动两组件及浏览器脚本 ESLint 零错误、7 个原 console 警告。CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --batch-writing 使用 37154/38154，保留 Vite 和 Node 警告。

75.3 追加。上述 Python 3.12.7、受控浏览器 Node 25.9.0、pnpm 10.34.10。相同 MySQL 命令单跑 test_plan_staging.py 一过。首次同批仅更换正文审查回执仍 200，修后同镜、位置、所属层、类别、引用序号和定位相同返回 409，另行授权才可继续。原受控断言保留，含无进展、人工取舍和两次修正，未覆盖定位文本变化、不同问题共用定位或全部委派组合。复验四个独立空库后容器自动移除，相关端口释放，四处浏览器目录、票树临时依赖和日志清理。同步 dd95330aa 只涉及其他位置的保存重放，未重跑上述交错。共享 TaskService 和 task_budget 涉及本批分镜快照、预留及释放，阶段全量回归需联验。
