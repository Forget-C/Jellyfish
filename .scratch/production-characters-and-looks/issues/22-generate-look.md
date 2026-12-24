# 22: 首次生成与重开

**What to build:** 经实际任务生成首图，关闭详情后可找回进度和原目标的结果。（S05a 用户故事 28、31、32、52、55、59、71）

**Blocked by:** 21

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。涉及生成时使用实际 Worker 和本地受控图片提供方，对照实收、任务回执和图片重读。对照规格样本 F。

- [x] 从已确认的制作角色发起一套造型的首图生成，核对实际受理目标、角度和任务。等待中的位置不可用于选图，只有收到有效结果才按本套建立初始主图和角度默认图。
- [x] 任务受理后关闭详情或切换角色再重新进入，仍能找回原任务进度、完成或失败原因。结果只回到原角色和原套，不能误投档案照或当前打开的目标。
- [x] 对照档案照生成与造型生成，核实生成目标相互独立。已有对象成功保存但任务提交失败时分开说明结果，用户可基于已保存内容继续，重试不重复建套。
- [x] 由公开任务、受控提供方实收和角色详情重读共同证明真实执行与可用图片。受理回执本身不代表文件已保存。

## Comments

第 22 票从 acbe41573 开始，功能提交 37918d7de，授权及失败回归 bb2f6c708，合入 ca198e97a。新增 d1ac225334c7 串联 ec52c15dbe05，旧套默认不处于准备状态。管理视图显式请求准备中的套别。任务提交和建套各有独立回执。默认列表只返回有可用图的套别。

- 首次运行真实浏览器找不到「生成新套」，补入口、套名保存、单角度受理及进度恢复后通过。补验执行中失败时最初等待「生成失败」超时，定位为受控图片提供方忽略 media_fail_next，改为实际返回 HTTP 400 后复验通过。
- Node 24.22.1、Python 3.12.7、MySQL 8.0.39，15122、18122、33122，每轮独立 jellyfish_check_s05a22_ 空库、媒体根、真实 Worker 与受控提供方。运行 front/tests/lookGenerate.mysql.mjs，末轮项目 045201ff-148f-40e8-a270-0575ca7069ec，角色 a64a7349-77cc-469b-b361-12475406cc48，雪夜套 ea200d8e-65f7-4cd0-985d-b84c86d04d91。停用提供方后明确提示设定已保存、请求失败，实收零次。恢复后同套重试，刷新角色详情时任务 7cf6cbbe77424ca6b6f2f070ee4139fd 正在运行，选图列表为空。解除受控等待后，正面首图 66e074a0-594a-4f62-a1a3-47cea14cc184 同时为该套主图和正面默认，任务 published 与下载文件 f8236dbe41105568afeb8dee1e475c4d 一致。72×96 造型图与后续档案图字节不同，仅套别请求含雪夜。第三次请求 cf21815d7ef04bfba639657f8909e939 返回 HTTP 400，重开仍可查失败原因，原成员及选择未变。提供方总计实收三次。
- 本树 FastAPI TestClient 读取 /openapi.json 后执行 pnpm --dir front run openapi:gen，忽略无关末尾空行。pnpm --dir front run typecheck 和 git diff --check 通过。复用只读 Python 依赖，python -m pytest -q tests/test_asset_task_access.py tests/test_task_worker_access.py tests/test_database_baseline.py tests/test_access_migration.py 共 44 通过、两条既有 Alembic 警告。含同次重放、变更请求冲突、错属角色、无效角度、降权、缺目标 Worker 拒绝。python -m pylint app 首轮新增 R0911，拆出套别归属核实后复查仅留原有 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。
- MySQL jellyfish_check_s05a22_migration_69709 空库 alembic upgrade head、downgrade ec52c15dbe05、upgrade head、current 通过，唯一头 d1ac225334c7。多角度、局部修改、迟到交付与同版全布局分别留待后续票，本票结果不替代第 41 票验收。
- test_migrated_mysql_schema_matches_application_models 在本票迁移库通过，1 条既有 Alembic 警告。已清理独立 MySQL 容器、浏览器服务、合成图片和运行缓存。
- 后端全量 python -m pytest -q --basetemp=/private/tmp/s05a22-all 首轮 1 失败、2435 通过、240 跳过、5 条警告，耗时 1875.52 秒。唯一失败 test_business_adoption_rejects_deleted_and_wrong_media 由测试手写目标缺少 look_angle 引起，独立复现 1 失败、3 通过。4e38284c4 改用正式 GenerationTarget，保留全部原断言，复跑 tests/services/test_task_files.py 四项通过。全量启动后本树同步过其他改动，结果仅作本轮回归。已清理临时数据库和缓存，快进至 dadace4ed 后 alembic heads 为唯一头 cf3748a06216。

审查后补验（基于 edc2e5c7f）。全量 MySQL 与独立 SQLite 均在 test_prompt_defaults.py:108 发现旧审计多出空的 look_image_id 和 actual_actor。只在这两项无值时省略，保留原有 template_id、template_version 的空值，并补验仅有原图或仅有演员的序列化。独立 MySQL 8.0.39 经 tests.isolated_mysql migrate、seed 到 b5d0ae4c2391 后运行 `python -m tests.isolated_mysql pytest -q tests/test_prompt_defaults.py tests/test_look_confirmations.py`，含 SQLite 和 MySQL 共 9 通过。FastAPI OpenAPI 与已有 JSON 完整相等。变更模块 pylint 无诊断，全量由集成轮核对。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 22.1～22.4 复核，3 项已验证、1 项修复复验。
