# 18: 选择内容衍生新套

**What to build:** 按需保留图片、默认选择、人选、说明和资源，新旧造型独立维护。（S05a 用户故事 38、45、46、49、50、60、74）

**Blocked by:** 08, 10, 14, 15

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。分别查看原套、衍生套与实际文件。对照规格样本 E。

- [x] 在同一角色下从工装衍生另一套，明确新名称，只选部分角度及适用的演员、说明、服装与道具。分别核对选中项、未选项、原套身份和形成来源。
- [x] 新套拥有独立图片成员及选择。选中范围包含原主图或角度默认图时保留有效选择，未包含时只在选中范围补选。没有有效图片时不能作为可用套别。
- [x] 分别改新旧套的名称、说明、图片和默认选择，再重开。两边互不覆盖，原套后续追加项不进入新套，仍共用的真实文件受到双方保护。
- [x] 取消、失败或同一次保存重试不留下可误用的残缺造型或重复套别。衍生仅复用已选内容，不触发生成。

## Comments

- 实施 6a194be18、928d90119，已同步 413d31ae1。新增 `POST /looks/{look_id}/derive`，角色锁内核实勾选项，独立成员使用原件，追溯信息仅记录当时的身份。合入 23 的 OpenAPI 冲突从本树 FastAPI TestClient 的 /openapi.json 重取，再跑 `pnpm --dir front run openapi:gen`，排除无关末尾空行。
- Node 24.22.1、Python 3.12.7、Chrome 1440×900、MySQL 8.0.39。独占 15118、18118、33118，按 01 设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、每轮独立 jellyfish_check_s05a18_ 新库和 JELLYFISH_BROWSER_OUTPUT，真实 Worker、本地受控提供方，运行 `node front/tests/deriveLook.mysql.mjs`。首次衍生 404，补接口后成员和默认选择通过。加入演员、说明和参考图时先返回 422，补字段与原套比对后通过。浏览器先因缺衍生入口超时，实施后遇同名图片预览与套别按钮匹配，限定 aria-pressed 的套别按钮后通过。
- 最后复验从角色林渡的工装 83d1f662-6299-4a12-8e87-95df465cd5c3 取消衍生无新增。再勾选正面两图、江涛、说明、大衣与眼镜，省略侧面与妆发，保存冬装 54fd3a42-cca2-4402-97ce-41b5b2f92179。两套分别改名、改说明与选图，原套追加背面、删除共用图后重开，新套保留原套名与原图，成员 32321972-b0a7-4b87-85f1-55d9014eafd1 使用文件 b4fc74dd8bc25cde8776911e44d1c81b，下载字节一致。反向移除新套成员后原套不变。两次文件删除均 409。模型调用零次。
- 公开接口验证原主图和角度默认优先于选择顺序，缺失时只在已选范围补选。空列表 422，重复成员、错文件、冒用演员、文字或参考不符、同请求改内容均 409。并发同请求返回相同新套，另发请求可创建同名新套。修改目标、来源改名和移除原成员后重放返回目标当前状态。
- Alembic 唯一头 38c2b76a10ed 接 e1dd0433ab17，空库升级与首轮旧模型合成库 stamp 原头后升级通过，原套 derived_from 为 NULL。`uv run --no-sync pytest -q` 指定 test_asset_access_api、test_asset_task_access、test_file_access_api，22 通过、11 跳过。在独立新库和 19118 临时 MinIO 下用 tests.isolated_mysql 补跑文件组，11 通过。`pnpm --dir front run typecheck`、git diff --check 通过。`uv run --no-sync pylint app` 仍报未改动的 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。本票容器、媒体与缓存已清理。跨角色留 19，全量与固定版本联验留 41。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 18.1～18.4 复核，4 项已验证。
