# 15: 主体、服装和道具依据

**What to build:** 保存具体参考图及用途，眼镜仍可独立使用，文字配饰无需建档。（S05a 用户故事 13、33、41、42、43、44、50）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。用可辨认的主体、服装与眼镜图片核对实际用途。对照规格样本 D。

- [x] 为一套造型明确保存同一主体的多张图、一项服装与多项道具参考。按具体用途、来源对象、图片、实际文件及所给角度逐一查回，可只保留其中适用的内容。
- [x] 眼镜用于造型后仍可作为普通项目道具管理。配饰也可以只写文字，不自动创建新道具、固定用途类别、选角关系或其他项目副本。
- [x] 预览或修改临时参考不更改长期资料。已保存内容不递归继承来源的设定和组合，来源后来换默认图不改变已保存的选择。
- [x] 同次混入多个主体、多项服装、错类来源或已失效图片时指出问题，不破坏原有有效依据。长期使用的具体图片受到保护。

## Comments

第 15 票 s05a-t15 从 5f75a9a2d 开始，067ba71a5 实施，943c3da3e 合入 af43f24b7 后复验。四项局部通过。按套保存明确参考，沿用角色参考规则和来源查询。当前展示名称随来源档案读取，选图按原成员和文件保留。未覆盖换角差异确认、生成批次和完整同版验收。

- Node 24.22.1、Chrome 1440×900、Python 3.12.7、真实 Worker、隔离媒体目录、本地受控提供方、MySQL 8.0.39。每轮单独的 jellyfish_check_s05a15_ 前缀新库，15115、18115、33115 端口，按 01 设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 和 90 秒启动窗口。在 front 运行 `node tests/lookReferences.mysql.mjs`。从项目角色林渡进入，选择库演员江涛两张及项目大衣、圆框眼镜。查看预览、应用后取消，原参考保持；重新编辑并保存只发出一次 PATCH。重新打开工装 090518e5-9887-444d-a7fe-c09c63b1a376，演员 7580a640-fe10-454d-be41-8ac601940db0 正面与侧面成员 2、3，文件 cde8cd49389a4a96bcd5c5cb7dd90a8d、beb11aa2d3fb47dda9c212bcb7805c71，服装与眼镜文件 e3b69350fc434bfdaf2cb1c2075673fb、d100e27b3f5d4d9294b51e53d807f000。各自下载与合成图字节一致。角色长期参考和选角保持空，项目演员和道具清单不变，模型调用零次。
- 公开 PATCH 首次拒绝 references 422，加入契约后查回主体两图、服装和两件道具。只保留适用图片、清空列表和文字发夹可独立使用。眼镜能改名，背包作为眼镜的参考没有递归带入。来源默认图更改不影响原选择。多个主体、两项服装、失效成员、错类、错文件或错角度均返回 400，原列表不变。首次删除来源成员意外得到 200，将套别纳入既有删除核查后，来源图片、道具和文件删除均为 409。背包解除最后一处引用后允许移除成员。
- 浏览器先因缺少参考入口失败。补入逐张选择后解决预览与操作同名、对照清单在合成道具建立前取值的问题。合入 10 后完整用例通过。另将 07 的 characterReferences.mysql.mjs 仅替换隔离端口与临时目录前缀复跑通过。
- Alembic 唯一头 ec52c15dbe05 接 b47ee36fa114。空库升级通过，首轮失败样本库按旧模型建库后 stamp b47ee36fa114 再升级，原有套别 6635e357-006d-489b-8a1c-b88973b3e2cd 保留，references 为 NULL。TestClient 从本工作树 /openapi.json 再生契约，执行 `pnpm --dir front run openapi:gen` 后排除无关末尾空行。合并后 `pnpm --dir front run typecheck` 和 git diff --check 通过。
- 后端 `uv run --no-sync pytest -q` 指定 test_asset_access_api、test_image_source_assets_api、test_project_resource_ownership_api、test_file_access_api 四组，49 通过、12 跳过。新库启用 19115 专属临时 MinIO，再经 tests.isolated_mysql 跑文件与资产权限两组 21 通过，含 11 条此前跳过的文件权限用例。合入前后 `uv run --no-sync pylint app` 仅报未改动的 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。共享删除检查涉及多类资源，全量 pytest 在合入 10 前启动，结果单独追加。
- 另起 MySQL 新空库完成迁移，执行 test_mysql_concurrent_same_upload_request_returns_one_object 与 test_migrated_mysql_schema_matches_application_models，2 通过（覆盖剩下的 1 条跳过），1 条 Alembic path_separator 弃用警告。
- 快进至 c804ff2a2 后，20 票的未保存保护使原用例在取消编辑后等待编辑入口超时。按实际交互先点「继续编辑」核对侧图草稿仍在，再点「放弃修改并离开」确认长期资料未变。复跑本票完整用例通过，工装 fd33e79d-837a-4bd2-9fcc-5d6d98742d78 保留正侧两张、服装与眼镜。只新增确认步骤和断言。
- 全量 `uv run --no-sync pytest -q --basetemp=/private/tmp/s05a15/pytest` 于合入 10 前启动，2435 通过、240 跳过、5 条警告，用时 1785.05 秒。全量运行期间本树同步了集成代码，结果限于该轮回归，不能作为 41 的固定版本验收。快进至 282d48e06 后复跑本票完整浏览器用例通过，工装 9835f6a8-57b3-4ef5-9c01-caa83eeab53a，眼镜文件 6bc696b0ed7645dd831a4c2f17f330d7。第 15 票专属 MySQL、临时 MinIO、媒体和测试目录已清理。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 15.1～15.4 复核，3 项已验证、1 项修复复验。
