# 31: 编辑冲突与在途输入

**What to build:** 双窗口修改选角或套别时保留双方内容，失败和旧回执不清空新输入。（S05a 用户故事 70、71、72、73）

**Blocked by:** 03, 20

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。用两个浏览器窗口与同一公开接口安排保存、刷新和回执次序，补验交错第 2 类。对照规格样本 B、C。

- [x] 两个窗口在同一角色上分别改选演员，另用相同初态修改同一套造型说明。后提交的一方能看见已生效内容并保留本次输入，明确重新核对后才采用冲突项。
- [x] 两个窗口分别编辑同一角色的不同套别，保存重开后两份独立修改都保留。不能用角色整份旧内容覆盖另一套更改。
- [x] 让旧保存回执和图片刷新晚于用户的新输入到达，核对编辑文字、选择、当前目标及焦点。旧回执只确认原提交的生效内容，较新的编辑仍能继续保存。
- [x] 提交失败后保留有效输入并允许对原目标重试。切换角色后，旧回执不清空新目标或让已改选的演员回退。

## Comments

在 8e31e4f00 起步，03、20 已集成。a5724f43e 实现编辑核对，1aa8724ab 合入 f4a7a8f92 的删除保护并从本树 FastAPI TestClient 读取 /openapi.json 后运行 `pnpm --dir front run openapi:gen`。未新增迁移，`alembic heads` 唯一 cf3748a06216。

- Chrome 159.0.8154.113、Node 25.9.0、Python 3.12.7、MySQL 8.0.39。每轮使用 s05a31 独立容器中的新空库 jellyfish_check_s05a31_ 加时间戳，33131，独立媒体和浏览器目录。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、JELLYFISH_BROWSER_OUTPUT、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 `node front/tests/lookConflict.mysql.mjs`。真实 Worker，纯编辑未调用模型。首轮 15131、18131，后续其他会话占用致 Vite 启动失败，改为 15331、18331。另遇建库及首次加载超时，改用独立 tmpfs 容器、延长启动及导航等待。
- 双窗口从未选角分别选江涛、吴凡，首次两次 PUT 都返回 200。引入 expected_actor_id 后第二次返回 409，重读显示江涛，保留吴凡。核对按钮一度因 loading 改名定位超时，固定无障碍名称后明确保存返回 200。工装造型说明同样先复现两次 PATCH 200，再验证 200、409、200。expected 只核对修改字段，未传原值的旧接口调用仍维持原行为。
- 工装、晚宴并发修改后分别读到「旧工装」「礼服」。延迟保存时首次被禁用的输入框阻断，修复后 1aa8724ab 的合成角色 58bbc60d-0d8c-4993-b2ed-45caec6f02d0 上实测初稿回执到达后仍可编辑新稿，焦点保留，断网失败再提交仅写入工装。选角回执后仍保留解除选角和焦点。并发两个原值为 null 的 PUT 只有一个成功，另一请求 409，重读与胜方相符。
- `pnpm --dir front run typecheck` 通过。backend 运行 `uv run --frozen pytest -q tests/test_asset_access_api.py tests/test_project_resource_ownership_api.py tests/test_image_source_assets_api.py` 并指定隔离 --basetemp，合并前后均 49 通过、1 跳过。`uv run pylint app` 仍有既存 app/services/chapters/tasks.py:431 R0916。整体验收留待 41，首图和图片默认竞争见 34。
- 补验图片晚到和切换角色，最初 CDP 延迟规则使用相对通配路径导致解析失败，改为完整 URL。最终同轮全路径通过，合成角色 73233afa-5e90-47fd-a8f6-4b25b8354325，工装 e62eee6a-7c10-46c0-ab38-dbafb8e86f15，晚宴 e8bec89b-37a2-4e09-8c92-42ab0030bbfb。晚宴图 200 晚于「白色礼服」输入，焦点和套别保持。林渡保存江涛后经浏览器后退重进周青，已选吴凡再收到林渡的 200，周青选项仍在，保存后两角色各自正确。原值字段错配、空演员原值均返回 422 且原数据未改。`git diff --check` 通过。

审查修复后，选角与套别编辑必须携带原值，旧评论中的可省略路径已关闭。双窗口复验及本轮其他问题见[逐项修复记录](../evidence/review-fixes.md)。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 31.1～31.4 复核，1 项修复复验、3 项已验证。
