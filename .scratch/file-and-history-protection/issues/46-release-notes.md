# 46: 主动放弃仅备注原件

**What to build:** 单独核对仅备注文件的默认排除、取消和明确纳入，删除后保留文字并标明原件缺失。（S12b 用户故事 48、58、62、86）

**Blocked by:** 44

**Status:** ready-for-agent

**规格对照**　F-03

**验收边界**　从真实浏览器中的业务位置与文件入口双向核对，经公开 API、隔离 MySQL、私有对象存储和实际 Worker 重读。交付与制作分别用 S09b、S10b 实际成果，独立试拍只作对照。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [ ] 仅有人工备注的样本默认不纳入，取消或未明确选择时不受理，原件及文字仍可查。
- [ ] 主动纳入并核对实际影响后才可受理，重读原件已删除及有意义的备注仍在，不能恢复播放。
- [ ] 额外同意不能覆盖新出现的使用或报告，影响有变化时要求重新选择。

## Comments

### F-03 本人逐件纳入

- 审查基线 6dc1c95e2，工作树起点 0e0d53364。44 的 yJoIvcek 已实测历史输出、选片竞争、Worker 和历史重开，沿用其配对画布、第一版旧输出、第二版选片和同字节独立副本。写测试前核对公开 API、浏览器、独占 MySQL、私有 MinIO、实际 Worker 和本机合成提供方，按仅备注、默认值、取消、影响变化、受理、释放、重开验证。未改任务、编排或 Trace。
- vM9kuhdz 首败。第一版仅有历史输出和备注，资格 extra_confirmation，但 deletion_project_id 为空。49tDsU36 加入入口后，详情首次加载与制样改写并发，等待原文超时。改为看到备注并勾选后再改写。zCJIinbL 在文件行排队未等到首个等待线程，随后出现请求上下文已关闭。查明单独保存备注未与删除串行化，改为仅在素材备注有变化时按文件编号排序取共享锁，缺失原件的原文字不阻塞普通编辑。
- 仅为已核清的场次画布历史输出增加仅备注入口。详情版本纳入画布与备注全文，额外选择受本人、文件及版本限制。沿用同屏核对、重新读详情和最终确认，取消清空选择。受理时文件排他锁内重新核权和核查依赖，底层另核对全量备注逐值相等，任何报告继续阻断。47 接手报告逐项核对。历史中按原件编号显示缺失标记和对应文字。
- S01b 18 不新增智能操作或更改任务采用结论。S02g.2 不增加任务字段、公共模型、迁移或文件引用类别，复用 TaskQueries 与原有任务终态。备注保存新增变动文件行锁，删除查询增加画布 ID。公开 DELETE /api/v1/studio/files/{file_id} 增加可选 confirmed_history=include。应用进程内 app.openapi() 导出，仅该路径有差异，pnpm --dir front run openapi:gen 同步 StudioFilesService。切表同版重验 44、46、47 的仅历史任务、选片保护、本人核对、Worker 清理和历史重开。
- 复建用 44 Comments 相同步骤，票号替换为 46。浏览器端口 41246、51246，MySQL 33246、MinIO 39346，空库 jellyfish_check_s12b46_时间戳，私有桶 jf46-时间戳，执行 node front/tests/planShot.browser.mjs --five-versions --history-check --delete-note。独立后端回归使用 33296、39396、jellyfish_check_s12b46py_时间戳和 jf46py-时间戳，沿用 44 的八组 pytest。临时入口 bash /private/tmp/jf12-46-run 和 bash /private/tmp/jf12-46-py。
- Lyl2Swdr 扩展第三版旧确认后新增报告，送验地址把 /runs 接到了查询串之后，405。按现有画布路径组装规则修正。dgzYHCt5 后端 88 通过、两项弃用警告。uv run --frozen --no-sync pylint app 10/10，后改动的 store.py 单项亦为 10/10。typecheck、productionJourneys.test.mjs 3/3、Chrome workbenchUi.browser.mjs 通过。未跑整套工作台。Vite CSS 嵌套、动态导入和 Node 弃用警告保留。
