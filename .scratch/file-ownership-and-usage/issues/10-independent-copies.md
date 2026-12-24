# 10: 资产副本与原件

**What to build:** 经现有导入或入库建立的副本独立可用，来源详情另行授权。（S12a 用户故事 38、39、49、52）

**Blocked by:** 03

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 F、I。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。相关授权或交错用同一公开路径配隔离 MySQL 和对象存储补验。

- [x] 通过现有合法导入和入库操作建立图片副本，重读原件和副本，核对文件身份独立、内容对应、各有真实归属。
- [x] 同名或同内容不合并文件。仅追溯来源不计作对原件的实际使用，另有明确原图引用时仍保护该引用。
- [x] 撤去原项目权限，副本在自身权限允许时仍可打开和下载。副本不能用来取得原件或无权查看的来源详情。
- [x] 对照共享原件与独立复制的读取结果，只验证已交付的复制路径，未接入的造型选择另列待联验。

## Comments

- 基线 `9f69ec158` 已含 03。按 F、I 用真实 Chromium 经项目文件位置进入演员详情，确认入库，再从乙项目演员页导入。隔离 MySQL、MinIO 与受控 admin、operator，按 `backend/tests/support/file_media_access.py` 装配，使用 `S12A_API=http://127.0.0.1:51210 S12A_FRONT=http://127.0.0.1:41210 SYNTH_GRANTS=/private/tmp/s12a-env/t10.PM5GDm/grants.json node front/tests/fileCopies.mysql.mjs`。
- 首轮定位匹配项目和演员两条链接，改用演员标签。样本 `7f453718` 乙项目导入图有成员却无文件归属，补同事务登记，`72bb5d9e` 通过。样本 `2dc63f06` 撤权后库副本仍带来源演员编号，列表和详情改按来源项目权限过滤普通成员的来源编号，保留独立副本和来源类别。角色转化回归暴露历史来源对象不存在时管理员也丢失追溯编号，保留租户管理员原有读取。只影响新导入登记，不回填旧数据。重新获取 OpenAPI 无变化，生成客户端仅文件尾空行差异，已排除。
- 复验 `6753272d`，原图 `b504570431f242bf87a9d5cc0303a4f8`、库图 `8bb9f0f9b26d46eaa945ea4791b404e2`、乙导入图 `a7d92f1fa4454ec9bf83c86ea319600e` 同名同字节，分别属于甲、库、乙的真实演员，各一处使用。增加明确参考后原图两处，删除被引用成员返回 409。普通共享原件 `3200bd4b90474944a1568e722771f5d5` 一份两项目。撤甲保留乙读取，甲演员 403，甲图详情、缩略图及下载 404，库和乙可读，乙文件页刷新后下载字节一致、预览可解码，异租户副本详情 404。角色转化另验两个来源编号均隐藏。
- `pnpm --dir front run typecheck` 通过。`uv run --no-sync pytest -q -rs tests/test_file_access_api.py tests/test_image_source_assets_api.py tests/test_project_resource_ownership_api.py` 39 通过 12 跳过，单独指向本票 MinIO 后重跑文件权限套件 9 通过 2 跳过，仍缺独立 jellyfish_check 库的行锁及 MySQL 测试。浏览器使用真实 MySQL。未证明并发时序或真实账号。`uv run --no-sync pylint app` 报未改动的 projects.py:244 E1101、chapters/tasks.py:431 R0916，默认统计缓存不可写。本票无 UI 改动，未跑全布局。
- 只读对照 S05a `edc2e5c7f` 的独立导入、角色入库与 productionJourney 路径。本票未合入该分支，档案照角度、定妆照、借图等造型选择待同版联验。
- 合入 T29 基线 `0badf6997` 后独立重启，按上方浏览器命令复验 `bef4d874` 全例通过，原图 `ac83ba215f864cec87a34237b322ca67`、库图 `a00025a6ca8e4e32a06cb4756739035a`、项目副本 `5e20bac695c7488e95868b01deced12c`，共享原件 `31a6ae1fc7a9480cbe057ed6f459dad2`。指定本票缓存对两个变更模块执行 Pylint 通过。独立服务与本票两容器已停止。
