# 84: 再次验收与旧流程退出

**What to build:** 选择部分或全部要求重新核验当前材料，独立出报告，退出专用返工追踪与复验。（S10a 用户故事 141、144、145、146）

**Blocked by:** 79, 80, 82

**Status:** ready-for-agent

**验收边界**　从真实浏览器的验收卡经公开接口、隔离 MySQL、文件存储、实际 Worker 与本地受控验收提供方核对。比对本次授权、材料实收、证据、报告和独立重读。

**规格对照**　J-07、J-09

- [ ] 在报告后另行授权重做或替换材料，分别复用全部及部分要求，按当前组合重新预检、选择顺序和授权。
- [ ] 每次形成独立报告，核实实收和当前材料对应。原证据、结论与文字说明保持，原件失效时明确限制。
- [ ] 退出画布验收专属返工追踪、自动关单及专用复验，保留普通再次验收、原报告查询和已有允许的来源，不影响旧场次剪辑。
- [ ] 旧建议、优化记录与新报告分别可查。打开报告或完成优化均不自动创建后续任务。

## Comments

- 79 的组合与顺序、80 的历史另存、82 的报告证据已有切片。复用 Chromium、公开 API、隔离 MySQL 和文件目录、实际 TaskWorker、画布助手与受控提供方。只核对报告会漏掉未授权调用和错发材料，只核对实收会漏掉历史被覆盖或专用接口仍可用。
- 首败为 reject 分支，助手刚出建议，原报告已经追加 pending 的 repairs。6dabe364c 删除专用追踪写入和 POST `/checks/{card_id}/reports/{report_id}/repairs/{repair_id}/review` 及 CanvasRepairReview。旧调用返回 404。保留旧 repairs、repair_id、历史复验报告查询及助手审批记录。新调用从验收卡按当前材料重新预检并确认，例如 GET `/checks/{card_id}/products/{run_id}/{node_id}/{position}` 后 POST 同路径的 `/runs`，部分要求传 item_id。无迁移，旧场次剪辑未改。83 先前的已应用关联为历史行为。
- 依 83 的隔离方式重放 `node front/tests/checkDirect.browser.mjs --repair`，画布 e80e2faef8b05092be1044b6141315d2。助手优化、撤销、重做和重开后，原报告无返工记录，仍只生成一次和验收三次。另行预检提交三图，改验当前第三张，整份两项及单项花纹分别确认，实收从青色变为金色、金色，第二次无光线要求。重开五份独立报告，原图证据和建议不变。
- 依 79 的隔离方式重放 `node front/tests/checkGroups.browser.mjs`，画布 acf4ee4ffe5653cdbf7afc2a57fc52a6。原组合为青色第二图、青色伞面文字和两条要求。替换并调序后只选格纹，确认前仍为五次，新增一次实收金色格纹文字、金色第三图和一条格纹要求，重开六份报告逐份比对。两个 MySQL 8.0.39 容器使用 jellyfish_check_s10a84 或 jellyfish_check_s10a84groups 加随机后缀，容器及临时测试目录已清理。
- backend 下 `python -m pytest -q tests/test_canvas_check_rework.py tests/test_canvas_material_rechecks.py tests/test_canvas_joint_checks.py tests/test_canvas_material_checks.py` 16 通过。隔离 SQLite 另跑 CANVAS_ASSISTANT_REPAIR_ONLY=1、CANVAS_ASSISTANT_TEST_API_PORT=18484、CANVAS_ASSISTANT_TEST_WEB_PORT=19484 的 canvasAssistant.browser.mjs 无异常。前端 typecheck 通过。8000 由其他进程占用，未读取该服务，直接核对本工作树 app.openapi() 与 front/openapi.json 完全相等，运行 pnpm --dir front run openapi:gen 并排除无关格式差异。目标 ESLint 中 canvasAssistant.browser.mjs 既有 followTurn 触发 no-inner-declarations，新增测试仅日志警告。
- 未实测既有返工历史库升级、主动放弃原件后的重读、旧场次剪辑全流程、真实语义、费用和未观测用量。本票不代签原件保护或跨阶段条件。
- python -m pylint app 10/10，沙箱未写入全局评分缓存。
