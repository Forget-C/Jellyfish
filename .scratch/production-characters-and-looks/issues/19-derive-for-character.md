# 19: 跨角色衍生

**What to build:** 把所选内容另存到同项目另一角色，来源更新不改变新套。（S05a 用户故事 30、45、46、48、49、50）

**Blocked by:** 18

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。在两个制作角色间核对来源和独立内容。对照规格样本 E。

- [x] 从林渡的工装衍生到同项目另一制作角色。明确目标和新套名后，目标角色可独立维护新套，原套仍只有原制作角色一个归属。
- [x] 新套只带入选中的素材和形成依据，保留原套来源，不把来源角色的默认选角、故事归属或编辑权带到目标。两端已有资料各自保留。
- [x] 修改来源、追加图片或更换默认后重开目标，核实内容和选择未跟随变化。仅有来源记录不等同于仍在用图，选用共用文件时保留实际依赖。
- [x] 同名目标、已失效来源和跨项目目标按实际身份及权限核对，不自动改投另一角色。失败时不得改变原套或覆盖同名新套。

## Comments

- 实现 8f984f53d，530994b29 合入 a308ebec0。以当前树 FastAPI TestClient 请求 /openapi.json 后运行 `pnpm --dir front run openapi:gen` 解决契约冲突，排除无关尾空行。沿用 18 的衍生接口、选择和文件使用规则，增加可选目标角色编号，双向操作按角色编号排序取锁，重放同时核对来源与目标。无新增迁移，`alembic heads` 为 cf3748a06216。
- Node 24.22.1、Python 3.12.7、Chrome 1440×900、独占 15119/18119/33119。按 01 设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 与独立 JELLYFISH_BROWSER_OUTPUT，MySQL 8.0.39 每轮新建 jellyfish_check_s05a19_ 前缀空库，隔离存储、真实 Worker 和受控提供方。运行 `node front/tests/crossDeriveLook.mysql.mjs`。首轮目标字段 422，补接口后同项目保存重放与跨项目拒绝通过。浏览器选择目标入口缺失超时，补入口后同请求改投第三人意外 200，再补来源请求核对，复验 409 且第三人无新增。
- 工装 35140a6d-771a-413f-b056-fef3487fa00d 只选侧面图及说明，保存到替身 3e03f5e3-f487-4892-a615-27b49598e871 的冬装 4d024fcb-a4a1-427d-8297-744465e1240f。未选服装、来源默认演员均未带入。目标编辑说明，来源改名、改说明、换主图、补图和移除侧面图，重开目标仍保留原来源与独立内容，原有夜班套不变。文件 bc1bbf3a1a235f3e9abb6ed338e1b37a 下载字节一致，删除返回 409。失效成员 409，跨项目同名目标 400，不存在目标 404，空编号 422。模型调用零次。
- `uv run --no-sync pytest -q tests/test_asset_access_api.py tests/test_asset_task_access.py --basetemp=/private/tmp/s05a19-pytest` 22 项通过。局部证据不替代 41 同版验收。项目内已有同名角色创建限制，未绕过该限制制造同名角色。跨租户及完整竞争组合留专项联验。
- 同树复跑 `lookBorrow.mysql.mjs` 和 `deriveLook.mysql.mjs`，仅在临时脚本替换本票端口与前缀。借图首次后端启动超时，设 CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 后两项通过。`pnpm --dir front run typecheck` 与 `git diff --check` 通过。`uv run --no-sync pylint app` 仍报告原有 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 19.1～19.4 复核，4 项已验证。
