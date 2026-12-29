# 55: 按确认清单逐件受理

**What to build:** 只受理用户确认且仍合格的项，回执分列受理、拒绝及待核实，撤权或取消不扩大范围。（S12b 用户故事 61、62、64、67、69、71）

**Blocked by:** 54

**Status:** ready-for-agent

**规格对照**　G-03、G-04、H-02

**验收边界**　从项目文件、全局文件管理或画布成果的适用入口走真实浏览器与公开 API，配隔离 MySQL、私有对象存储。实际受理后以 Worker 结果和独立重读核对。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 用户在具体清单明确确认后才逐件提交，重核当前主体、归属、完整依赖、原件状态及历史影响，普通审批或制作许可不生效。
- [x] 分别查到受理、未受理及待核实结果，只有受理项停止新使用。旧页面失去项目操作或租户管理权限时不得越权。
- [x] 被拒或未选项不改变归属及历史，其他合格项可继续。取消整单无副作用，明确区分受理和实际完成。

## Comments

- 起点 3739c1e88。54 的 Iyz6Eq20 已实测 15 件七类同单、预计值随勾选重算、取消后重读。核对已确认的全局文件页 Chrome、公开 API、空 MySQL、私有 MinIO、实际 Worker 与本地受控生成边界。只操作本轮隔离合成样本。53、54 保留原入口。
- kpk4K3V7 首败，核对后找不到「确认永久删除」。复用文件管理和项目文件的同一清单，提交期间冻结勾选和取消，按明确纳入的原件逐件核对未保存选图并调用 generated client。复用既有单件删除事务，项目、原件、完整使用与历史影响逐件重核。新增 batch_revision 将核对限定到租户、本人、原件、用途登记及既有归属与历史版本。拒绝批量旧版本冒认已处理原件。无批量版本的单件约定保持。
- 1NX9z2iC 首轮通过。取消前后详情与报告一致。本人纳入双报告原件 a854a1be，受理后显示正在删除。522b1b55 清单打开后新增备注，拒绝且保留备注。独立上传件 9b343d2f 在发送时中断，显示待核实。三件逐项提交，未选副本、受保护选片不提交，非受理件仍可下载。Worker 及重放后仅少 generated/005b5b97a1864db58a9764232762cc46/0，报告不变，管理和清理未新增生成调用。
- 根目录用 Node 24、Chrome、FFmpeg 和本票独占 33255 的 jellyfish_check_s12b55_时间戳、39355 私有桶 jf55-同时间戳、41255/51255 前后端，执行 node front/tests/planShot.browser.mjs --five-versions --history-check --file-impacts --batch-review --accept-batch。临时入口 bash /private/tmp/jf12-55-run。未单独复跑项目页、画布跳回、双主题和布局矩阵。56 补各类变化，57 核对已受理响应丢失与跨页面查回，58 另验 S11 普通审批与制作授权，59 核对实际空间。本票无助手删除工具或审批触发路径。
- S01b 18 未改变智能任务采用、阻止或恢复，无 Trace 判定。S02g.2 20 无新增任务字段、查询、业务引用、迁移或持久模型。OpenAPI 仅 FileDetailRead 和文件 DELETE 新增可选 batch_revision，隔离进程 app.openapi() 导出并同步 generated client。任务表切换后同版复跑，核对历史、选片、备注、报告、受理和实际释放。
- cCYTYm6R 补验通过。无效版本及另一管理员沿用原核对均 409，非管理员 403，项目只读拒绝旧确认，恢复原身份后独立重读不变。771883aa 受理后下载 410，ba01ffc9 新备注保留，04399b9a 待核实，Worker 清理后重放 409，桶仅少 generated/8722fa6271544fc8ae1f802e0bf8d96e/0。后端 test_file_deletion_api.py、services/studio/test_files_delete.py 共 5 通过，uv run pylint app 10.00，pnpm --dir front run typecheck、productionJourneys.test.mjs 3/3、git diff --check 通过。定向 ESLint 无错误，12 条测试日志警告，保留原 Vite 动态导入及 Node 弃用提示。
- c9d152784 同步 4d4e56a96 后，RawIXI0S 同版重建退出 0。d28933a7 已受理，a6ff6878 未受理，87075ea3 待核实。仅减少 generated/076674a3a6114300997a7d0f0c0b5d27/0。
