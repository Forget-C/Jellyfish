# 73: 唤醒与撤销竞争

**What to build:** 交换前场完成、撤销、修改和重复唤醒顺序，只有有效授权能启动一次。（S09a 用户故事 13、15、16、17、124）

**Blocked by:** 19, 20

**Status:** ready-for-agent

**验收边界**　经真实业务入口和公开接口配隔离 MySQL 复现交错。任务沿用实际 Worker 与本地受控提供方，核对各方回执、受控端实收及独立重读，不调用真实模型或媒体。

**规格对照**　I-05

- [ ] 分别让前场完成先于和晚于撤销，并同时发送重复通知，核对各次有效授权及下游实际启动次数。
- [ ] 交换前场状态改变、说明保存、唤醒与取消先后，只有真实依据、发起人资格和额度仍有效时最多启动一次。
- [ ] 撤销单场、撤回全部未启动工作及等待失效仅作用于匹配范围，不误停独立工作，已受理任务仍可追查。
- [ ] 缺两个必要前场时即使同时完成也不转为自动串联。回读等待原因、剩余条件及下一步与受控实收一致。

## Comments

### S09a I-05 唤醒与撤销竞争

起点 b7661668b 已含 19、20，先同步 eab03155a，再合入 0818bae05。沿用故事 13、15～17、124 已确认的真实浏览器、公开方案保存与任务回执、独立重读、隔离 MySQL 和受控实收边界。36a0cba36 为独立公共提交。POST /api/v1/film/tasks/{task_id}/cancel 可传 {"queued_only":true}，在任务锁内核对状态与历史启动事件。终态返回原回执，已启动未终结返回 409，省略仍可登记运行中取消。通过本票 workload 的隔离 API 获取 /openapi.json，完成写入后 pnpm --dir front run openapi:gen。深比较仅 TaskCancelRequest 变化，剔除无关空行。2f560edf9 设计进度按本次工作或整个方案逐项撤回。551550573 修复并发撤回并补验证，无迁移。

- 73.1 通过。单前场开门场景。撤销后重放仍是原任务。停止 Worker，同时重放两次完整前场保存和两次后场授权。首次误期望一次 409，实际相同镜头重放返回同一版 200，核对两份同为修订 3、授权均为原任务。唤醒后仅撤回大厅，开门继续。受控提供方已收到请求时，首败 70f5e950 返回 200 且错误登记取消。修后 409，无取消意图，任务 a4817f02 成功。说明变更、前场失败、撤销及重放无额外外发。实收身份 1、前场失败 2、开门 3，方案汇总请求 5、工具 2。
- 73.2 部分通过。手动保存导演说明使原等待失效。无关树梢变化保留，实际引用时长变更后领取失败。已解除等待、领取前撤去发起人操作权，恢复后重放仍为 task_access_denied，无外发。首次误从 status 读取 error_code，改为 result 重读通过。额度充足的正例已核对，双场唤醒争用不足额度交 75 联验。受控成员，未验证真实账号。
- 73.3 通过。浏览器 --wait --withdraw 首败缺批量入口。补齐后初次只选择第 2 场，未找到两项按钮，改为先核对范围内一项，再勾第 3 场。并发撤回首轮一项 200、一项 500，MySQL 1213 涉及任务主键与 ix_tasks_deadline。禁止串接的未唤醒等待不扫描下游后，同场景章 97e1e164、方案 cf79af21、任务 4e846740 和 68aab1ad 双 200，重读均取消，方案和方向、媒体实收无增量。单项撤销和失效对照见 73.1、73.2，已受理原任务可查。批量逐项裁决，不保证跨项事务。
- 73.4 通过。缺钥匙和伤势时 409，无等待任务。两个必要前场并发保存，相同修订一个 200 一个 409，回读仍缺一项，按最新修订补齐后只可手动继续。独立第 4 场可用，任务列表无自动增加，实收仍为 4。手动继续任务 3e5387fb，实收增至 7，包含两处获准状态。

复建使用无项目 .env 的票树，Python 3.12.7、Node 24.22.1、pnpm 10.34.10。backend 执行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。核空 37118、38118、39173，启动单独 MySQL 8.0.39 临时容器，仅绑定 127.0.0.1:39173，合成口令。每项新建 jellyfish_check_s09a73 加独立后缀的空库。backend 设置 JELLYFISH_TEST_MYSQL_URL=mysql+aiomysql://用户:合成口令@127.0.0.1:39173/库名，分别执行 .venv/bin/python -m pytest --noconftest -qs tests/agent_validation/test_名称.py，名称 mysql_plan_access、plan_wait、plan_multi_wait 各 1 过。根目录以相同格式设置 CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python"，node front/tests/planDraft.browser.mjs --wait --withdraw。默认 Node 18 启动失败，切换 24。隔离临时存储、实际 Worker、受控提供方，无真实模型语义和费用验证，未观测用量未知，零增量不代替阶段正控。

backend 未设 MySQL 变量运行 .venv/bin/python -m pytest -q tests/test_task_{admission,dispatch,worker_access}.py tests/agent_validation/test_plan_{wait,multi_wait}.py，53 过 3 跳过。全 app pylint 10.00，补死锁修复后 task_service.py 单项复验 10.00。pnpm --dir front run typecheck 和 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/ShootingProgress.tsx tests/planDraft.browser.mjs 通过，6 个 console 警告。保留既有 UUID 序列化、Vite 样式、动态导入及 Node 弃用警告。共享基础设施全量回归由阶段统一协调。自建容器、五套浏览器目录、临时依赖与日志已清，端口已释放。
