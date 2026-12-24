# 17: 跨角色引用一张图

**What to build:** 同项目借用明确图片，保留来源依赖且不取得原套编辑权。（S05a 用户故事 27、47、49、50、77）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。从来源与借用两端分别重读。对照规格样本 E。

- [x] 同一项目的第二个制作角色从第一位角色的工装选取一张侧面图，明确目标与用途。重开只读到选定图片与来源，不复制整套资料或取得修改原套的权限。
- [x] 来源改名、追加成员或换主图后，已保存引用仍对应原文件。不得根据同名套别、角度或当前默认重新解析已选图片。
- [x] 借图期间原成员和实际文件受保护。解除该处使用时，来源造型和其他使用方均可继续查看图片，不自动删除原件。
- [x] 跨项目直接引用专属图片或伪造来源套别时拒绝使用，不能通过引用改变角色归属或影响默认演员。

## Comments

第 17 票从 ca198e97a 开始，同步 b8291a5c6，代码 d139c794a。目标角色的 `GET/POST /api/v1/studio/entities/character/{character_id}/looks/borrowed` 查询和保存引用，同路径追加 `/{image_id}` 后 DELETE 解除当前借用。借用以目标角色、原成员唯一定位，同时固定原文件、用途。借用期间阻止移除该成员，沿用来源的项目文件使用保护原件。未将借图加入档案、套别或生成输入。

- Node 24.22.1 运行 `front/tests/lookBorrow.mysql.mjs`，沿用 01 的隔离变量。每轮新空库 jellyfish_check_s05a17_ 加时间戳，独立 MySQL 8.0.39、Worker、文件目录、Chrome 1440×900 中文，端口 15117、18117、33117。公开借图首次 405，补接口后回读成功。最初移除已借成员因外键返回 500，增加锁内逐成员核对后返回 409。浏览器先因缺少借图入口超时，补入口后两字角色名自动插空格导致定位失败，禁用自动空格并按对话框和图片序号定位后通过。
- 项目 71b8b696-8c74-422c-940d-de6c78afc489，叶青借林渡工装侧面 393e5833-4db3-4003-ae8f-6bb64be94808 用作「袖口细节」。重放仅一条，目标无新套，来源改名「旧工装」、换主图和追加后重读文件仍为 bb10d6418c2a588ea98730f3340e1aee。空白用途 422，套别或文件错配 409，跨项目 400，冒用目标路径改来源套 404。项目与默认演员不变。
- 删除来源成员、文件与借用角色均为 409。秦风另借同图，叶青解除后来源成员仍拒绝移除，秦风读回同一文件。通过项目资源角色详情再借，独立会话重开核对来源、用途与文件，界面确认解除。最后一处借用解除后移除成员成功，原件下载字节一致。未调用模型。跨租户、删除并发、替换、全部布局及 41 同版验收未计入。
- Python 3.12.7，Alembic 唯一头 e1dd0433ab17 接 d1ac225334c7，专用空库升级、降回前一版再升级通过。FastAPI TestClient 读取本树 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，同步集成后重建契约，排除无关空行。`pnpm --dir front run typecheck` 和 `git diff --check` 通过。`uv run pylint app` 合并前报原有三项，合并后仅余未修改的 schemas/studio/projects.py:244 E1101 与 services/chapters/tasks.py:431 R0916。
- 合并前启动全量 `uv run pytest -q --basetemp=/private/tmp/s05a17-pytest`，按集成安排中止，已运行 515 通过、11 跳过。保留 /private/tmp/s05a17-pytest.log，未判全量通过，最终集成需重跑。合并后 `uv run --frozen pytest -q --basetemp=/private/tmp/s05a17-targeted tests/test_{tenant_models_api,tenant_access,asset_access_api,image_source_assets_api,file_access_api,file_deletion_api,file_usages}.py` 57 通过、12 跳过。独立容器、浏览器临时目录、缓存、合成文件和测试库已释放。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 17.1～17.4 复核，3 项已验证、1 项修复复验。
