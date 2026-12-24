# 30: 项目内删除边界

**What to build:** 仅归属当前项目且符合条件的普通文件可直接核对删除，多项目文件在项目内只允许移除当前归属。（S12a 用户故事 65、66、67、68）

**Blocked by:** 25, 29

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 G、J。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。移除和删除只用可丢弃样本。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 仅归属当前项目的合格普通文件，授权操作者可以直接核对并确认删除原件，无需先移除唯一归属。取消时原件仍可读。
- [x] 对同一文件新增另一项目归属，即使双方均未使用，项目内也只能按条件移除本项目归属，直接提交永久删除同样受限。
- [x] 全局核对仍受既有授权、实际使用和保留规则约束。不得提供能跳过其他项目保护的入口，也不开放历史原件释放。
- [x] 确认时可辨明移除和永久删除的不同后果。无权限或确认影响不符时维持原有归属，不暴露其他项目的信息。

## Comments

- 起点 `0badf6997` 包含 `303f00319`、25 和 29。沿用 G、J 的 Chromium、公开 API 和受控主体。项目内仅租户管理员且有该项目删除权可提交，核对唯一归属、来源和实际使用。按项目、原件顺序加锁，在同一事务中解除已核实的普通上传归属并经原有全局保护申请删除。省略项目参数沿用 29 的全局判断。
- `node front/tests/fileDeletion.mysql.mjs` 首败 `ab740854` 缺少项目资格，补契约后 `a17adf99` 通过范围检查。`e54e7366` 预览找不到删除入口，补项目确认后 `a0b7ebf5` 通过。浏览器取消、焦点恢复、390 宽重开、新增归属或长期参考后旧确认被拒，归属不变。多项目仅显示移除，直接提交 409。读、操作、撤权均 403，未披露另一项目。未知来源后补归属仍拒绝。唯一项目原件 `fed083157b7a498e835fea1e59c2f4a6` 确认后提示受理，重开不列出、下载 410。全局预览另验中英文、两主题与两宽度。
- `node front/tests/fileCanvas.mysql.mjs` 项目 `6abaafcc` 经真实 Worker 与本地受控提供方，历史输出无项目删除资格，指定项目直接删除 409，重读字节一致。活动输入、待交付等原回归通过。仅验证先后提交，不抵算重叠并发、真实账号或 S12b 完整物理清理。
- 从 51230 获取契约并执行 `pnpm --dir front run openapi:gen`，排除无关尾空行。`pnpm --dir front run typecheck` 通过。`uv run --no-sync pylint app` 仅既有 projects.py:244 E1101、chapters/tasks.py:431 R0916。文件删除 API、服务和访问测试先跑 5 通过、11 因测试桶未启用跳过，另建本票独立 jellyfish_check_t30 并正式迁移后补验。隔离目录 `/private/tmp/s12a-env/t30.dkieRe`。服务重启一次遇旧端口未释放，等待本票进程退出再启动完成复验。
- 同步 `d5a185971` 后在隔离桶启用 JELLYFISH_TEST_STORAGE，`python -m tests.isolated_mysql pytest -q tests/test_file_access_api.py tests/test_file_deletion_api.py tests/services/studio/test_files_delete.py` 16 通过，无跳过。重启后 `node front/tests/fileDeletion.mysql.mjs` 样本 `937f1cde`、项目删除 `34570e20a167459ebaf6d5e3f518673b` 及 `node front/tests/fileCopies.mysql.mjs` 样本 `fe57cdd9` 通过。本票 Worker、服务及隔离容器已停。全量由 32 另验。
