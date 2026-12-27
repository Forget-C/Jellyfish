# S10a 双线审查修复复验

原审查固定比较 `3d074dc0d…69ae3494f`，覆盖 316 文件、309 提交。以下记录原 Standards 与 Spec 报告指出的首个偏差、独立修复和复验边界。修复分支从 `69ae3494f` 建立，在 `fa1f5429b` 同步集成进度 `d117b2458`。保留[逐项原记录](96-index.md)和所有原始失败，本页不重算条件分母，不替其他阶段签收。

## Standards

| 原报告 | 实际修复及复验 | 尚未覆盖 |
|---|---|---|
| P2 范围确认把已停止跟踪的风险卡列为可提交 | `416f554eb`。原先两张视频卡均显示可提交。独立画布中先让受控提供方丢失响应，停止跟踪，再混选普通卡。现在可提交摘要为一次、一个视频、8 秒。详细信息提示原卡单独核对，实际批量请求只有普通卡，分别显示已受理和未提交。 | 未核实真实费用。 |
| P2 批量取消请求前清空所有勾选 | `33efaad99`。让一项取消请求断线，原先失败节点已取消勾选。现在排队任务进入取消终态，断线的运行项仍勾选，可单独重试。未选项成功，受控提供方生成、查询、下载次数分别为 7、5、4，另验单项取消明确确认。 | 不保证真实远端已停止或退款。 |
| P2 中断及续收文档缺少画布例外 | `c47511d0d`。逐行对照 TaskService.requeue_unsent_canvas_media、resume_canvas_output 和 TaskWorker._resume_canvas_output，修订[任务执行架构](../../../docs/development/architecture/task-execution.md)。仅原领取者标记一致、未发送且无远端号的执行中画布媒体可重新排队。远端成功后的指定故障可间隔 5 秒续收，最多追加 3 次，取消后不再续收。 | 本项仅做文档和实现比对，未新增故障注入。 |
| P3 多卡核对把选择动作标成主按钮 | `5ac3a8624`。原先已选动作变为 primary。两卡分别选择保留手改和采用整组后，两个已按下选项均为 secondary，最终更新为 primary。首次修后复跑在更早的“更多制作操作”等待超时，未延长等待，换独立空库原样重跑通过，含撤销、重做和重开。 | 未覆盖全部窗口尺寸或主题。 |
| 可能重复解析制作归属 | `eab29b1a4`。主拍法、备选和旧稿无位置三组经同一公开入口验证，改名后仍可受理，解绑后旧令牌过期，历史保留原归属。相关非 MySQL 用例 23 通。 | 执行指纹使用模型，历史恢复面向可能缺字段的旧快照。未将旧快照强制转成新模型，保留两处解析。 |

## Spec

| 原报告 | 实际修复及复验 | 尚未覆盖 |
|---|---|---|
| 高，单图截断会替换完整输出 | `3256403a3`。同卡先返回有效 PNG，再返回前 40 字节。原先成功，修后失败且无登记输出，旧当前输出不变。沿用多图原件解码。旧模拟提供方使用文本或无效 PNG，首次扩展检查 13 失败、1 夹具错误，按不同像素生成有效 PNG 并保留字节断言。修后相关组 94 通、1 处旧 Base64 断言失败，修正该断言后 mixed 和共享资产组 4 通。 | 单图未单独跑下游外发，已有多图用例验证下游仍取原第三张。未验证所有真实编码器。 |
| 高，自由画布失权后保存无关修改失败 | `ffec403be`。撤权后原先保存另一镜返回 422，仅略过旧位置检查仍因重新登记保护返回 404。现在原保护行保留，另镜可保存，解除一处共用选片后另一处保留，新增用途或重新选用仍被拒绝，下载仍为 404。公开 API 三组 28 通。同步后含跨项目借用和编译拒绝的筛选回归 8 通。 | 未覆盖撤权与删除、取消同时发生的全部顺序。 |
| 中，未完整任务的独立原件不能进入镜头对比 | `dcf279c43`。第二张图截断时原先找不到第一张的对比按钮。修后第一张能和旧成果并排解码，按原位置选用后重读保存文档仍指向该项。原任务仍失败，当前模型输出仍为此前完整结果。 | 浏览器本轮实测失败分支，未单验取消分支。 |
| 中，34 原先仅只读审查 | `0f948b7cb`。首败为无修正授权框。增加逐卡一项候选授权，复用画布助手原预算、租约、检查点，另起无工具上下文复核。沿用 S09a 的新增引文判断，只有获准且有原问题新落实的字句或新设计引文才追加。初始审查 2 次调用，每项每轮修正及复核各 1 次。默认一次及停滞各实收 6 次，允许追加且有进展时 8 次，达到上限不再追加。首卡候选保留，上游问题不改，重开无新增调用。已有引用组 8 次，核对片段身份、选区外排除和重开。 | 返回文本候选供人工核对，不自动写入或重绑引用。未跨分支合入 S09a。未覆盖图片、所有编写来源、外发未决时中断恢复、真实质量与费用。 |
| 验收缺口 | 原审查时 375 条中 10 通、345 部、18 待、2 缺。以上仅追加实测片段。 | 30–35、39、66、72–73、81、92 等其余证据仍须回原票核对。旅程和布局不替代专项。 |

## 复建

- 不加载项目环境文件。使用 Node 24.22.1、已安装依赖的 Python、ffmpeg、Playwright Chromium。每个浏览器脚本单独起 MySQL 8.0.39 临时容器，空库名为 jellyfish_check_s10afix_ 加随机后缀，数据库仅映射本机随机端口。确认下表端口未占用。只传 HOME、PATH、CANVAS_TEST_PYTHON、指向该独占库的 CANVAS_BROWSER_DATABASE_URL 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000。脚本创建独立临时存储和合成内容，使用公开接口、实际 Worker 和本地受控服务。每次结束停止本次临时容器。
- 根目录逐行执行下表命令。每个参数独立启动一次，运行编号仅用于核对。

| 命令 | 前端 / 后端端口 | 观察结果 |
|---|---|---|
| `node front/tests/canvasHistoryAccess.browser.mjs --charge` | 29355 / 28355 | Charge risk excluded |
| `node front/tests/productionDrawer.browser.mjs` | 19341 / 18341 | c3f70e98806551c5991f288ed43ab33e |
| `node front/tests/shotPlanning.browser.mjs` | 19314 / 18314 | 3ecb357f23545d2393ed818cd9e3428a |
| `node front/tests/shotResultHistory.browser.mjs --partial` | 29390 / 28390 | Partial selection passed |
| `node front/tests/shotPrompt.browser.mjs --once` | 19328 / 18328 | a1160116b9e556bb969381d9a42a2c0c |
| `node front/tests/shotPrompt.browser.mjs --stalled` | 19328 / 18328 | 47d8776b9ce055cf969296ea6643668e |
| `node front/tests/shotPrompt.browser.mjs --correct` | 19328 / 18328 | be1f6ef8c66e55559aa971f8cb43a8ea |
| `node front/tests/shotPrompt.browser.mjs --reference` | 19328 / 18328 | 48e1c999dc105f49b8fbf956488fd406 |

后端从 backend 运行以下隔离合成用例。助手恢复及技能组 14 通。Pylint 对比 `69ae3494f`，assistant.py 同有 6 条诊断，包括 E1136、R0911、R0916 与 W0611。其余本轮生产文件未见新增诊断。

```sh
python -m pytest -q tests/test_canvas_access.py tests/test_generation_canvas_saved_media.py tests/test_generation_canvas_reference_save.py
python -m pytest -q tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_images.py tests/test_generation_canvas_mixed.py tests/test_canvas_mcp_shared_asset_images.py -k 'not mysql'
python -m pytest -q tests/test_canvas_assistant_recovery_api.py tests/test_canvas_assistant_skills_api.py -k 'not mysql'
python -m pytest -q tests/test_canvas_file_borrow.py tests/test_canvas_access.py tests/test_generation_canvas_images.py tests/test_generation_canvas_shot_productions.py -k 'free_canvas_reference or project_canvas_reuses or truncated_single or batch_admission_and_history or borrow'
```

前端从 front 执行 `node_modules/.bin/tsc --noEmit` 通过。集成回归另发现英文文案遗漏，原报告 21 条，本轮授权界面另 3 条。`3627dc521` 同步补齐 24 条及新增 t 调用的 113 条，`node --test tests/localeResources.test.mjs` 从 1 败变为 2 通。此项只证明资源与插值检查，不代表所有动态文案的英文展示已验收。

`node --test --test-reporter=dot tests/*.test.mjs` 在沙箱内因本地监听 EPERM 和 Chromium 启动受限出现 37 个失败。获准在隔离工作树运行同一命令后，152 项通过，退出码 0。视觉证据夹具测试只验证工具行为，不作人工目检签字。

## 复查 69ae3494f…3699e8f57 追加的两项多稿问题

- **高，同卡混合提案。** 同一张已有单段的视频卡收到整稿 A、整稿 B 和独立时长三个组，首跑有两份正文差异却无单选项，单选数 0，预期 2。`cc77528a6` 仅将同一正文的独立整稿纳入单选。时长另列 8 → 5 秒，默认不选。选择 B 并勾选时长后实际保存 B 和 5 秒，未选稿 A 不进入正文。仍拒绝缺少同目标组处置、自动全批、同时同意两稿三类请求，均为 422，修订不变。
- **中，第二稿不可编辑。** 首跑选 B 后找不到“编辑候选”。`9ed5b1e8a` 按原卡、目标、候选和原文关联编辑稿，进入时实际显示 B，只有 B 的对比跟随编辑。确认只拒绝同目标原稿，另行用当前画布修订保存整段手改，不代批其他组。混合提案编辑后原时长仍为 8 秒。并发用例在写入前通过公开接口先存另一份手稿，编辑稿请求返回 409，重开保留并发手稿。
- 复建沿用本页隔离约定，端口 19328 / 18328。每行单独使用临时空库，在根目录运行 `node front/tests/shotPrompt.browser.mjs` 加所列参数。受控文本均为 3 次，进入对比后没有新增模型调用。成功保存的用例覆盖撤销、重做、另一获准会话重读和零媒体、零验收调用。并发用例核对冲突和重开，不计作成功保存。

| 参数 | 合成画布 | 核对结果 |
|---|---|---|
| `--mixed --duration` | de850843324a523c9b8330a71fe601ef | 选 B 和 5 秒 |
| `--alternatives --edit` | e51431858d5e51218c43eabbbfee2632 | 选 B 后编辑、保存并重放同一保存回执 |
| `--alternatives --manual-conflict` | 9197d4dc40f1529583be7ce132306482 | 并发写入不被覆盖 |
| `--mixed --edit` | 8f042487bb8c558d8b7762e0a867be42 | 只采用手改，保留 8 秒 |
| `--mixed` | 6897bdeef5885067b5097ad4855c2c0e | 选 B，不选时长，保留 8 秒 |

另复跑 `--multi`（033a07d7e64254aeac0569848194dc89）和 `--edit`（fc2112ce6386576badd0977275a62328），三卡四稿逐卡选择与原单稿手改均通过。backend 下 `python -m pytest -q tests/test_canvas_assistant_edit_api.py tests/test_canvas_assistant_versioned_api.py -k 'not mysql'` 50 通、2 未选，MySQL 另由浏览器实测。front 下 `node_modules/.bin/tsc --noEmit`、`node --test tests/localeResources.test.mjs`（2 通）通过，目标 ESLint 无错误，浏览器测试有 9 条日志警告。

手改沿用原两步流程。原候选拒绝成功后若修订冲突或失权，新稿可能未保存。未验证跨轮互斥、复合引用编辑、真实模型语义与费用，保留[票据 29](../issues/29-whole-prompt.md)原始未验收记录。
