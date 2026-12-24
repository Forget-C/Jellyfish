# 70: V1 升级与回退

**What to build:** 在空库和合成旧库复验正式升级、重复初始化、在途承接、阻断与回退。（S02d 用户故事 123～129、133、139）

**Blocked by:** 69

**Status:** ready-for-agent

**交付范围**　G 集成。沿用 S02b 受理与恢复，按适用路径复用 S02c 预算与停止规则。

**验收边界**　V1 仅沿正式迁移和种子入口使用一次性空库及合成旧库，覆盖成功与失败回退，不接触实际部署。

- [x] 按已确认最低版本核实备份、版本、表结构、父链、唯一性和活动任务。停旧写入、升级、初始化、检查后启动新版，重复运行不重置用户配置、默认项或模板。
- [x] 比较原 ID、时间、署名、原文、画布、文件地址、JSON、审批、快照、引用及回执。无新增创作、错属、历史丢失或媒体搬迁。
- [x] 终态、排队、待答、检查点、本地中断、远端已受理、回执未知和已批准未执行分别走原协议。对照用量、在途占用与实际新增请求，旧授权不扩张。
- [x] 版本不支持、孤立链、归属矛盾和唯一冲突可定位并停止不安全升级。用匹配版本及备份复验回退，所有结论注明实际支持边界。

## Comments

V1 在 `be46731dd` 验证。只使用一次性 MySQL 8.0.39（READ COMMITTED、独立回环端口和内存卷）与临时 SQLite。旧代码取自 `git archive 41aedcb49 backend`。新旧均不加载开发配置。合成样本停写后才备份，两个版本不并行写入。

- **版本和重复初始化。** 在各自的 backend 目录运行 `uv run --no-sync python -m app.scripts.migrate_database`，再运行 `uv run --no-sync python -m app.scripts.seed_system_data`。空 MySQL 两遍后只有一行设置、四条系统模板、零任务。另以 `python -m alembic upgrade 68e14fd0c209` 创建链根，合成一行超时 73 的设置，在确认旧单用户来源后仅迁移时加 `--confirm-single-user`，到达单头 `69ad3f92bc11`，保留 73，租户为 default。跨 `174afba8895d` 仍要求 providers 为空。SQLite 另测 v1.1.0 `a9d237cc18e1`。
- **旧库与备份。** 旧版正式迁移至 `ea8a7c8ad015` 并初始化。合成 18 行，含编辑过的系统模板、模型与默认选择、封面和缩略图键、项目、章节、历史 8、保存回执、画布修订 3 和回执、审批主体和决定、远端在途任务。按 information_schema.columns 排序保存原始列清单，逐表读取原列并按整行对照。停写后用 `mysqldump --single-transaction --set-gtid-purged=OFF` 导出，样本 SHA-256 为 `f3802888d56f549739dda5e81f3d98d5bb0d295244582bf5035eb772d3f34e83`。通过 mysql 将备份导入另一个空库，核对 82 表后再升级。未确认来源时正式入口拒绝；确认后日志列出旧任务及审批。迁移并初始化、重复迁移并初始化两次比对均一致。超时 93、默认模型 m、模板版本 7 与非默认选择、operator 和 reviewer 署名、时间、引用、JSON、摘要与回执均保留。原任务带旧记录标记，归属 default/admin，文件同属原管理员。新版公开 `GET /api/v1/studio/chapters/ch?project_id=p` 返回 200 和原文。
- **阻断和恢复。** 每个反例从同一备份另建独立库。断开章节父项目、预置 files.tenant_id、在取消 storage_key 唯一约束后插入重复键、填入未知 revision，分别定位到缺失项目、归属列、重复键和未知版本，均未向 projects 新增归属列。另在备份副本将 system_actor_image 改为非系统模板模拟冲突，迁移完成后种子以 reserved template conflict 阻断，不启动新版。用原备份恢复到独立空库，以匹配的旧版正式入口核实仍在 `ea8a7c8ad015`，82 表原列原值全部一致，旧版同一章节 GET 也返回 200 和原文。未使用 downgrade 或 stamp，未在失败库上继续写入。
- **在途与回执。** 在 backend 用 `uv run --no-sync pytest -q tests/test_database_baseline.py tests/test_access_migration.py tests/test_legacy_execution.py` 跑原有 22 项，全部通过。新增 `test_upgrade_preserves_saved_chapter_request_and_history` 单跑 1 项通过，核对换主键后保存请求、指纹、结果、时间与历史记录。SQLite 合成旧库升级后启用真实 Worker 和回环提供方，排队与本地检查点恢复各仅实收一次，终态不再跑。待答、待追加和前置等待不抢跑，失联仍占一次额度。视频审批使用受控 HTTP 传输，旧决定原样保留，合法申请一次 POST，依据变化零请求，已有受理或远端编号不补发，查原视频和内容。旧批准重放仍是原决定，不将未提交的选择视为批准。
- **边界。** 这里验证默认单用户升级和合成旧任务接续。文件仅比地址、封面引用与内容摘要字段，迁移期间未连接对象存储，不代表旧媒体实际读写已验证。媒体字节与授权另见 73，浏览器旧命令见 58、74。MySQL 的历史比对和 SQLite 的 Worker 协议验证分别计，未对同一份 MySQL 备份启动 Worker。未验证实际部署、真实多账号、混写、外部模型或 S06d。
