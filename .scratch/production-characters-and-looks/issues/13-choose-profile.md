# 13: 明确补选档案照

**What to build:** 将选定的造型图或可用参考图纳入档案，保留来源套别。（S05a 用户故事 19、21、22、27、62）

**Blocked by:** 02, 04

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。区分已保存档案、补选中的图片和来源造型。对照规格样本 C、G。

- [x] 在只有定妆照的角色上选中一张明确的造型图，确认档案用途及角度。重开可见该档案成员，原套和其他角度仍在，未选图片未进入档案。
- [x] 从已有可用参考补选档案照时核对来源和权限。直接采用外部主体图沿用独立复制，来源随后换图不应改变已采用档案照。
- [x] 对照空档案首次补入与已有档案追加，主图和视角默认只按档案范围确定，不把来源套内的选择写回原有档案。
- [x] 放大、取消、来源失效或复制失败不留下误用图片，不自动执行入库或换角。

## Comments

第 13 票在 282d48e06 开始，合入 ca198e97a 后于 5977d99e1 完成局部验证。新增 POST /api/v1/studio/entities/character/{entity_id}/profile-images。沿用角色图片表，套内图共用原件，主体参考另建独立文件，同一文件同一档案角度重复确认复用已有成员。

- Node 24.22.1 运行 `front/tests/chooseProfile.mysql.mjs`，沿用 01 的启动变量，每轮新建 jellyfish_check_s05a13_ 前缀空库。MySQL 8.0.39、Chrome 1440×900 中文、真实 Worker、隔离存储，端口 15113、18113、33113。首次补入接口 404，补接口后曾遇建表超时，延长启动等待后首图与重放通过。首次外部参考 422，加入来源校验及独立复制后通过。首次追加测试误传 request_id 得到 422，纠正后因无补选入口超时。补入口后一度在写响应前读到一张图，另一次受追加成员编号排序影响找不到侧面图。改为按实际角度定位并等待保存响应后通过。
- 角色 001fe516-5e87-4dd8-965d-d2e828bc2f3e 仅有晚宴背面和侧面，放大、取消后档案为空。明确将侧面选作正面后重开只见成员 4，同为主图和默认图，原套重读一致。再选库演员 ecfc145d-5544-4831-84ca-639d4a1c4bab 正面成员 2，独立副本为档案成员 5，原选择不变。来源换图后旧请求 400，副本下载字节不变，重开核对缩略图和主图。未换角、入库或调用模型。
- 错角色或错文件 404、缺视角和错误用途 422、其他项目演员即便共用文件仍为 400。隔离存储拒写时 409，档案清单不变，恢复后重试仅一份副本。未覆盖写入存储成功后数据库提交故障、跨租户、全布局与 41 同版验收。
- Python 3.12.7。从当前树 FastAPI TestClient 读取 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，舍弃无关行尾空行。合并后再生，`pnpm --dir front run typecheck` 通过。`uv run --frozen pytest -q tests/test_{asset_access_api,image_source_assets_api,asset_task_access,task_worker_access,asset_analysis_tasks,asset_image_runtime_credentials,structured_asset_fields,structured_asset_prompts}.py` 指定独立 basetemp，合并前 107 通过 1 跳过，合并后 108 通过 1 跳过。`uv run pylint app` 首次报本票 profile_images.py R0916，拆开父链核对后仅余未修改的 schemas/studio/projects.py:244 E1101、services/studio/asset_task_access.py:23 R0911、services/chapters/tasks.py:431 R0916。无新增迁移，alembic heads 唯一头 d1ac225334c7。专属容器、测试库及合成媒体已释放。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 13.1～13.4 复核，4 项已验证。
