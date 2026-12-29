# 08: 失去最后读取依据

**What to build:** 撤权后自由画布保留结构，原件、缩略图、分段下载、导出及外发重核，独立副本另判。（S12b 用户故事 19、69、79）

**Blocked by:** 02, 03

**Status:** ready-for-agent

**规格对照**　H-06、B-06

**验收边界**　沿用 S12a 真实浏览器、公开 API、隔离 MySQL 和私有对象存储。按业务位置、文件详情和另一获准会话的重读分别核对，后台处理走实际 Worker。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 按读取、项目操作和租户管理分别撤权。仍有一条有效依据时按权读取，失去最后依据时自由画布保留结构、明确不可用并阻止取材和外发。
- [x] 逐一核对原件、预览、缩略图、分段读取、导出领取、既有 MCP 和新签发。旧限时地址按实际有效期另列，不承诺即时失效。
- [x] 独立副本按自身依据继续可用，旧页面不能借来源详情、缓存选项或既有授权新增越权行为。

## Comments

### B-06、H-06 失权复验

- 复建沿用[隔离环境](../../../backend/tests/support/file_media_access.py)，每轮空 MySQL 8.0.39、私有 MinIO、公开 API、Vite 与 Chromium，另设独立 TMPDIR 隔离临时导出。[自由画布](../../../front/tests/fileFreeCanvas.mysql.mjs)打印 revoked 后在同环境 backend 执行 `python -m tests.support.file_media_worker`。只用本地合成媒体和图片提供方。
- 首次 t08.H12yjF 临时管理授权未生效，受控身份仅支持固定管理员。测试装配增加同一成员的动态管理权。t08.9Ss6ix 通过管理权和项目降权，普通内容卡导出返回 CANVAS_EXPORT_SCOPE 404。改用独立章节画布真实生成结果复核领取，不改变导出范围。t08.7L3A30 通过，样本 adb66685，原件 1cbb0158，失权任务 394f59a1，重选任务 686396ba，项目成果 f930b645。S10b 交付成果待联验。
- [媒体读取](../../../front/tests/fileMedia.mysql.mjs) t78.y5XP4l 通过。合成视频 25084cfc 在甲撤权后按乙下载，音视频 Range 206 字节一致。撤乙后旧列表预览提示不可用，详情、下载、Range、缩略图 404。另一租户同名同字节仅能取自己的原件。缩略图按公开端点验证，未断言独立缩略图对象。独立副本及旧引入弹窗复用[03](03-independent-copies.md)的 t03.TP82Or 证据。
- 后端 `pytest -q tests/test_canvas_mcp_file_export.py tests/test_canvas_file_export.py tests/test_canvas_mcp_shared_assets.py tests/test_storage_configuration.py tests/test_file_access_api.py tests/test_kling_canvas_recovery.py` 首轮 31 通过，16 跳过。16 项在独立 jellyfish_check_access08 与私有桶经 tests.isolated_mysql 复验全部通过。MCP 用本地 Streamable HTTP 合约核对项目私有原件排除、共享副本使用、限域一次领取与 900 秒过期。未启用公网 MCP。
- [交付存储合约](../../../backend/tests/test_storage_configuration.py)新增交付副本读取中撤权后 19 项通过。受控 OSS SDK 边界确认撤权后无新签发或重传，既发地址有效期参数 3600 秒，期内仍可能有效。公网终点不在本地授权范围，未实测公网地址存续。文件管理不调用生成，未新增智能执行或观测入口。
- 同步 01 后在 `e0192d064` 上加验读取依据，t08.rYAVzE 退出 0。管理权单独可读，撤销后读取 404。项目操作降为读取后从甲移除 403，仍可读。仅乙时按项目读取。全撤后自由画布 dbfae87d 保留结构并提示不可用，旧预检 409，已排队的 addaec90 失败 input_file_missing，外发 0。另选丙的合法合成图后本地提供方实收 1 且字节一致，制备项目成果另 1 次。项目成果 cca57798 只读时领取字节相同，撤权后旧领取和新导出均 403，原件下载 404，管理员会话仍可下载。前端 typecheck 通过，ESLint 仅 7 条日志警告。

- 98d6adeda 核对。H-06 t08.lN1f4d、t81.LBD6Y2。撤权后旧领取和导出 403，下载 404，预览、Range 和缩略图均拒绝，获权者及异租户对照仍可读。旧任务失败未外发，重选后实收一次。SDK 合约 10 通过，不新签、不重传。 见[复验与限制](../evidence/final.md)。
