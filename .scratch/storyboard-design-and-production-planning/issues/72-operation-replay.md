# 72: 重复操作与未知回执

**What to build:** 批量启动、采用、拆合、重试和编写遇重复或丢回执时只核实原操作，不重复生效。（S09a 用户故事 7、69、70、109、124）

**Blocked by:** 18, 28, 54

**Status:** ready-for-agent

**验收边界**　经真实业务入口和公开接口配隔离 MySQL 复现交错。任务沿用实际 Worker 与本地受控提供方，核对各方回执、受控端实收及独立重读，不调用真实模型或媒体。

**规格对照**　I-04

- [ ] 逐项对批量启动、候选采用、拆合、单份重试和主动编写模拟双击和网络回执丢失，同一次同内容只生效一次。
- [ ] 用同一次操作提交不同范围、不同正文或新决定，旧确认不能重放，原成果和真实引用保持一致。
- [ ] 未知外发先核对原受理和可查回执，不能确定时保持待核实，不重发、不把未知消耗记零。
- [ ] 对照实际请求、业务结果及重开进度，成功项不重建、已撤下内容不复活，无重复执行或重复计费。

## Comments

起点 173f660e1，含 18、28、54，快进至 eab03155a。I-04 复用已确认的真实入口、公开请求与回执、受控端实收和独立重读。浏览器回放层将一次真实提交并发发两次，扣住两份响应，只交付第三次同内容回执，再用相同授权改内容核对拒绝。模拟双击形成的重复请求与丢响应，未模拟断网后浏览器重启恢复本地未发送表单。

- 72.1、72.2 拆镜首败 409/200/409/409。原镜已撤下，旧修订不能取回刚生效的结果。方案内部保存最近一次拆合或结构采用摘要，仅紧邻修订、当前编辑权和相同内容方可重放。重测等我对白拆镜 771af0e1、合镜 d888f3e1 均 200/200/200/409，修订 5，改切点或拍法拒绝，重开原句与其余镜头一致。
- 72.1、72.2 分镜启动改场次、候选采用换任务及声音审查改场次，三组各 200/200/200/409。重开仅镜 3f6bec44，生成三次、审查两次文本请求。最初 MySQL 样本沿用 SQLite 模型编号 404，换编号后禁用能力提示超时，保留两次失败。重放模式改走已有 --inspect 旅程，未验 MySQL 禁用能力提示。
- 72.1、72.2、72.4 方案 105e3e08，图片与后段主动编写、三次仅后段重试、三份保存共 8 组均 200/200/200/409。改正文拒绝，独立窗口重读图片正文、引用及位置不变，修订 13。首轮实发四次，后三轮六次均只重试第七秒起的片段，规则位置本地生成。另四类切点删除后镜再发旧提交均 409，重读未复活。
- 72.3、72.4 回环提供方在分镜第二次请求断开，首次换请求号仍 200。对已失败且 chapter_request_unknown 的相同分镜输入阻止再次受理，原号仍查原回执。SQLite 与隔离 MySQL 实际 Worker、Agent、Skill 和工具复验，身份一次、分镜两次，原任务 unavailable 非零，换编号 409，手稿未改。原混合分组用例保留所有断言，将中断移至其他生成之后，再采用已成功候选。未观测消耗未知，未验真实语义、费用或外部提供方事后查账。未知阻断按同一输入判定，未覆盖全部等待前场组合。视频正控与全量回归留阶段联验。

复建使用无 .env 票树、Python 3.12.7、Node 24.22.1、pnpm 10.34.10。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。启动只绑定回环 39172 的独立 MySQL 8.0.39 临时容器，每轮新建 jellyfish_check_s09a72 加独立后缀空库。设置 CANVAS_BROWSER_DATABASE_URL=mysql+aiomysql://用户:合成口令@127.0.0.1:39172/库名、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python"。根目录 node front/tests/planTiming.browser.mjs --replay 分别追加 --split、--merge（37172/38172），node front/tests/planDraft.browser.mjs --adopt --replay（37272/38272），node front/tests/planShot.browser.mjs --batch-writing --replay（37372/38372）。保留既有 Vite 及 Node 警告。

backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_draft.py -k "unknown or mixed_action_batches" 两过十未选，另设 JELLYFISH_TEST_MYSQL_URL 为新库运行 -k unknown 一过十一未选。同入口 test_plan_{merge,split,structure,timing}.py 十过，追加删除重放后 test_plan_split.py 四过。uv run --offline --frozen pylint app 10.00，pnpm --dir front run typecheck 通过，四份浏览器脚本 ESLint 无错误、14 处既有 console 警告。无迁移或公开字段变化。容器已自动移除，端口释放，七份浏览器输出、票树临时依赖与日志清理。
