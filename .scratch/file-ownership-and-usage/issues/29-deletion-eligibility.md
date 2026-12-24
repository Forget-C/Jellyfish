# 29: 现有删除资格核对

**What to build:** 全局删除复核真实依赖和权限，存在隐藏引用、未核清依赖或需要另行确认历史释放时保留原件。（S12a 用户故事 32、40、65、68、72）

**Blocked by:** 07, 16

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 J。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。移除和删除只用可丢弃样本。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 从已有全局删除入口核对原件、影响范围、不可恢复性及租户管理资格。仅凭可读或项目操作权限不能永久删除。
- [ ] 以隐藏引用、固定记录、专用封面、长期参考、动态源视频和活动任务为对照。仍有实际依赖或无法确定状态时保留原件，响应不泄漏隐藏位置。
- [ ] 区分独立提取成果与仍依赖来源的处理。已结束任务仅有历史时保留现行约束，涉及备注、验收材料或额外释放决定时不提前放行。
- [x] 对现行允许的无项目普通样本核对取消和明确确认，筛选命中、闲置或阅读详情不会自动申请删除。

## Comments

- 起点 `8a7f871a9`，包含 `303f00319`、07、16。复用规格 J 的 Chromium、受控多客户端和隔离 MySQL / MinIO。目录状态不授予删除资格。全局预览仅给租户管理员提供无项目且可核实的普通原件确认。服务端锁内重读，仍走原异步删除。已核清的历史输出沿用已有约束，未开放历史输入释放。独立上传和已有归属的首次解除可核实来源，后补加入再移除不能把未知改为闲置。
- `node front/tests/fileDeletion.mysql.mjs` 首败 `9105e3fb` 缺少资格，`e7c6d7a6` 通过。样本 `9ed37109` 删除项目后原件未知却返回 200，修正后 `b2a7f886` 返回 409、下载不变。样本 `9ddcc192` 预览无删除动作，补确认后 `1f19984e` 与 `42b18781` 在桌面取消、窄屏重开、新增归属后旧确认 409。只读和项目操作均 403，移除新增归属再明确确认，提示已受理，重开不再列出，下载 410。后者另验专用封面、长期参考、后补归属及筛选保留。
- `node front/tests/fileFixedLocations.mysql.mjs` 样本 `fc3263a1` 未核实制作登记 409。`S12A_PENDING=1 node front/tests/fileProcessing.mysql.mjs` 项目 `75874b9d` 启动 Worker 前后原视频 409，独立选帧、音轨和尾帧可下载，解除来源后独立成果仍在，选帧和音轨可重选。`node front/tests/fileCanvas.mysql.mjs` 项目 `b0eca78c` 以真实 Worker 和受控提供方核实活动输入、待交付、历史和受限读取。未从浏览器构造真实固定记录、备注或验收材料，未联验 S05a character_look、真实账号、全部并发时序和 S12b 完整清理。未知登记仍保留。
- 后端首轮 96 通过、22 跳过、1 失败。另在本票临时 MySQL 中建独立 `jellyfish_check_t29`，经 `python -m tests.isolated_mysql migrate` 后跑 pytest。取消消费再删画布、删除两个项目的两条旧用例都已由详情核实为 unknown，原期望 200 改为拒绝且重读原件字节。两个 `real_database_commit` 上传及释放测试等待 commit_started 超时，归档基线同命令均复现，未修改。未重复运行其他票负责的后端全量。隔离日志 `/private/tmp/s12a-env/t29.Nwl8EA`。
- 运行 `python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py tests/test_generation_canvas_lifecycle.py tests/test_independent_canvases.py tests/test_files_storage_api.py tests/test_project_cover_api.py tests/test_file_deletion_api.py tests/services/test_task_files.py tests/services/studio/test_files_delete.py tests/directing/test_api.py tests/test_generation_canvas_api.py -k 'not real_database_commit'`，136 通过、上述 2 项未选。覆盖隐藏长期参考、实际固定记录的既有 API 回归、独立画布既有历史输出删除和 Worker 重试。合并重复返回条件修正本次 R0911 后，重跑文件删除、访问和画布生命周期三组，21 通过、同样 2 项未选。`uv run --no-sync pylint app` 仅剩既有 projects.py:244 E1101、chapters/tasks.py:431 R0916，沙箱未允许写入全局 pylint 统计缓存。
- 从 51229 获取 OpenAPI 后执行 `pnpm --dir front run openapi:gen`，排除生成器无关的末尾空行差异。同步 `9f69ec158` 后 `pnpm --dir front run typecheck`、`git diff --check 303f00319 HEAD` 通过。重新启动服务后 `node front/tests/fileDeletion.mysql.mjs` 样本 `08f81725` 原件 `00cf21bc08a34eb092ed82b71d581a2b` 全程通过，另覆盖中英文、mist / solid、1440 与 390 宽度，触屏打开、键盘取消和焦点回到入口。仅验证先后提交，真实重叠交 37。已停止本票 Worker、服务及隔离容器。
