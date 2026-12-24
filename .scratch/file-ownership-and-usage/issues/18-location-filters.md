# 18: 项目、章节与画布筛选

**What to build:** 按真实位置组合查询，防止同名误配和跨项目拼接。（S12a 用户故事 11、12、50）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 E。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。

- [x] 从全局或项目目录按项目、章节和画布组合查找，项目内始终限定当前项目，候选仅含有权查看的位置。
- [x] 同名章节、同名画布能明确区分，指定其中一个只返回该目标关联，已有按名称查找能力继续可用。
- [x] 同一文件在不同位置具备不同条件时，不跨项目、跨章节拼接关系制造命中。无相应位置的文件不凭名称附会关联。
- [x] 改名后按实际目标查找，失效或无权候选不泄漏身份，清除条件后恢复当前范围内的文件。

## Comments

- 起点 a9a20a3a5，含 303f00319。复用 04 和规格 E、I 的公开目录 API 与 Chromium 入口。使用 stage.sh create/check/init/serve 18 隔离 MySQL 和 MinIO，目录 /private/tmp/s12a-env/t18.QTFyzM。首次检查 MySQL 未就绪，重查空库、空存储通过后才初始化。
- 首败 f577c775 指定章节和画布仍返回同名无关文件。新增按真实固定来源和当前卡片、画布成果核对的交集，88f3d27c 排除跨章、跨项目拼接。6b21ea8a 缺少位置候选返回 404，新增受控候选后 27182c51 只读主体只见获准项目，撤权后候选与原查询均为空。
- 3c70bae0 两处目录缺少精确入口，初版 ae2214c0 弹层未挂载，改为固定弹层容器按打开加载。283268b2 两入口查找、清除、改名重开与删除后失效通过。ee3d58a4 调整视口后立即读宽度遇到弹层重新定位，改等布局稳定。按 stage.sh serve 的三个环境变量在前端快照执行 node tests/filePosition.mysql.mjs，60a45afc（共用文件 8050367b5d194276876243c6f682753b）增加同章同名画布、390 和 1280 宽度检查通过。第二章只返回共用文件，第一章同名另一画布仅返回单独引用的文件，标题查询保留同名并集。按实际位置分页前去重。
- 从 51218 取得 openapi.json，pnpm --dir front run openapi:gen，仅保留契约变化。pnpm --dir front run typecheck 首次发现上传重置仍调用旧章节状态，移除后通过。backend 执行 uv run --no-sync pytest -q tests/test_files_catalog_api.py tests/test_file_usages.py tests/test_files_api_responses.py tests/test_studio_files_service.py 通过 11 项。uv run --no-sync pylint app 报既有 projects.py:244 E1101、chapters/tasks.py:431 R0916，均非本票改动。
- 仅合成样本和受控身份，不抵算真实账号。未跑全量、真实模型、历史画布和大规模位置压力测试。验收样本以已保存内容卡为主。
- 与 16 集成复验。基线 `cd34e079c` 合入 `0501a7815`，保留详情汇总，接入位置过滤。隔离目录 `/private/tmp/s12a-env/t98.Hlxc21`，从 51298 重新生成契约与客户端，核对可见计数字段保留。41298 Chromium 顺序运行 `node front/tests/filePosition.mysql.mjs` 样本 `2b155972` 和 `node front/tests/fileAssetLocations.mysql.mjs` 样本 `9fa6be66`，位置筛选、可见计数及资产用途双入口各 40 组布局通过。typecheck 通过，`uv run --no-sync pytest -q tests/test_*file*.py tests/test_studio_files_service.py` 22 通过、11 跳过，Pylint 仍仅上述两项既有问题。
