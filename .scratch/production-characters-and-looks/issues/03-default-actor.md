# 03: 明确指定项目演员

**What to build:** 已有角色可指定、换选或解除一名默认演员，同一演员可出演多个角色。（S05a 用户故事 8、9、10、11、12、16）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。用两个项目及资产库的同名演员对照。对照规格样本 B。

- [x] 在已有制作角色上从未选角开始，指定本项目演员甲，保存并重开。另一角色可同时选择甲，两者保持不同的名称与制作要求。
- [x] 把首个角色换为乙，再明确解除。每次读取至多有一名当前默认演员，另一个角色、两位演员档案、原有图片和故事资料均保持原样。
- [x] 核对同名的库中演员与不同项目演员。直接指定共享对象、其他项目演员、已失效演员或非演员对象时拒绝写入，保留原人选，不按姓名代选。
- [x] 选择后取消或保存失败不改变已生效的演员。已有默认选角受到直接引用保护，改选和解除均不删除演员。

## Comments

第 03 票分支 s05a-t03 基于 acd1c6f66，合入 ab573c241 后四项局部通过。保留 31 的并发冲突、后续交错及 41 同版验收。

- 在独立 MySQL 8.0.39、隔离存储、真实 Worker 和 Chrome 下运行 Node 24.22.1 的 `front/tests/defaultActor.mysql.mjs`，端口 15103、18103 和 33103。沿用 01 的启动变量和每次新空库约定。项目角色林渡 f8faac77-5089-420a-806f-f50097ffe2d5 和林海 2cff02e0-4f0b-4a91-bed3-58060f6d07a2 明确共用项目演员江涛 2c4fd20a-6d71-4526-8b1c-e576af94dc60，保留各自设定。
- 首轮公开读取缺失字段，后续补充 default_actor_id。明确 PUT /api/v1/studio/entities/character/{entity_id}/default-actor，传 actor_id 或 null。拒绝同名库中与其他项目演员、已删演员、非演员对象，均返回 422 并保留原选角。首次删除在用演员触发外键 500，补引用检查后返回 409。整项目删除也曾触发外键 500，批量更新被受限会话拒绝，改为同事务锁定并逐角色解除内部选角后返回 200。
- 浏览器先因缺少选角入口失败，增加独立选角弹窗后修正取消按钮空格匹配。从项目角色列表重开林渡，取消换选、提交前删除候选人导致保存失败、改选吴凡、解除、重新指定江涛。四次浏览器写请求均为选角，无生成请求。重读另一角色、两份演员资料、已上传档案照成员和原文章节一致。
- Alembic 唯一头 730de3ac51fa。空库升级通过，首轮基线 ORM 建表并经公开接口建档的合成库 stamp 69ad3f92bc11 后升级通过，三条旧角色 default_actor_id 均为空。用当前工作树 FastAPI TestClient 从 /openapi.json 读取契约再运行 pnpm --dir front run openapi:gen，舍弃未涉及模型的纯末尾空行变化。
- pnpm --dir front run typecheck 通过。uv run pytest 的 project_cover_api、project_resource_ownership_api、project_resource_pagination_api、asset_access_api、image_source_assets_api 五组首次 2 失败，修正后 54 通过、1 跳过。uv run pylint app 仍报告原有 app/services/chapters/tasks.py 第 431 行 R0916，未改章节代码。

第 03 票迁移兼容性复验（s05a-t43，基于 5d52d9b82）。仅将 730de3ac51fa 的升降级改为 batch_alter_table。

- Python 3.12.7、Alembic 1.18.5、SQLite 3.45.3 下运行 `uv run --frozen pytest -q tests/test_access_migration.py tests/test_database_baseline.py`，首次 8 失败、6 通过，SQLite 直接 ALTER 外键触发 NotImplementedError。修复后同环境 `.venv/bin/python -m pytest -q tests/test_access_migration.py tests/test_database_baseline.py` 全部 14 通过，仍有两条 Alembic path_separator 弃用警告。合成 SQLite 副本从 head 降至 69ad3f92bc11 再升到 head，foreign_key_check 无异常。
- 隔离 MySQL 8.0.39（33143，jellyfish_check_s05a43_aa73）空库依次执行 alembic upgrade 69ad3f92bc11、upgrade 730de3ac51fa、downgrade 69ad3f92bc11、upgrade head。降级后列消失，重升后两端均保留默认演员索引、演员 RESTRICT 和项目 CASCADE 外键。alembic heads 唯一头 a18ef24b1670。仅验证本次迁移，未重复浏览器或第 41 票整体验收。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 03.1～03.4 复核，3 项已验证、1 项修复复验。
