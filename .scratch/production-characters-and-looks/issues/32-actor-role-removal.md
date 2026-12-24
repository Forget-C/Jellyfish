# 32: 演员与角色移除

**What to build:** 删除前核对默认选角和所属造型，先处理有效使用，取消或失败保留原状。（S05a 用户故事 8、12、40、75、76、80）

**Blocked by:** 03, 08

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。从角色与演员两端查看影响和最终状态。对照规格样本 A、I。

- [x] 同一演员由两个制作角色明确指定。尝试移除该演员时能核对实际使用，解除其中一处后仍保护另一处。解除选角本身不删除双方资料。
- [x] 对拥有多套定妆照的角色查看移除范围。逐项辨认所属套别及已知使用，先处理必要依赖，不把仍在使用的造型静默删除或移交给同名角色。
- [x] 取消、替换失败或无法查清使用时，保留原角色、人选和套别。可安全移除时由用户明确确认，重新核对后只对已确认的范围生效。
- [x] 核对其他角色、独立资产副本、未涉及的文件和故事资料，均未随之修改。已保存的项目造型无需依赖当前打开的准备草稿才能读取。

## Comments

第 32 票从 1ff10b581 开始，快进集成 8e31e4f00 后提交 27d62ce96。以下为专项证据，保留第 41 票同版验收。

- 本票端口 15132、18132、33132，独立 MySQL 8.0.39 容器 jelly-s05a32，每轮新建 jellyfish_check_s05a32_ 加时间戳空库。Python 3.12.7、Node 24.22.1、Chrome 1440×900、真实 Worker 与独立媒体目录。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 后在 front 运行 `node tests/actorRoleRemoval.mysql.mjs`。首轮后端未在默认期限就绪，延长启动等待后进入业务检查。
- 首次 GET /studio/entities/{entity_type}/{entity_id}/removal 返回 404。添加检查后列出林渡、林海，解除一处仍列另一角色且 DELETE 409。随后角色检查缺少 looks，补齐后工装标明借图人林海，晚宴单列。初次用旧确认删除已新增选角的赵恒返回 200，修复后 409 并保持选角。兼容原有直接 DELETE 调用，始终核对使用，界面额外提交 review 校验用户确认时的范围。
- 首次确认框找不到林渡，接入生成客户端后从项目演员与角色列表核对受阻项、取消和明确删除。无效换角 422，原选角保持。解除最后一处选角后删除演员，重读另一角色、借图、两套造型、入库副本与图片、章节原文均未变，原文件下载与上传字节相等。未调用模型。
- 本树 FastAPI TestClient 获取 /openapi.json，再运行 `pnpm --dir front run openapi:gen`，排除无关空白变化。`pnpm --dir front run typecheck` 通过。后端 `uv run --frozen pytest -q tests/test_asset_access_api.py tests/test_image_source_assets_api.py tests/test_asset_task_access.py --basetemp=/private/tmp/s05a32-pytest` 57 通过、1 跳过。`uv run pylint app` 仅报既有 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。本票无迁移，alembic heads 唯一头 cf3748a06216 接 38c2b76a10ed。
- 本票未单独验证生成中拦截、库端浏览器删除、核权服务中断、并发写入、故事图谱与多视口双语布局。检查章节和造型独立读取时没有准备草稿。未运行同版全量。
- 最终脚本通过。林海解除借图后逐一移除工装、晚宴最后一图，预览空套清单为空，带 review 删除林渡 200，再读 404。工装原图 e46bb47c0e2d43b694ff11545cee1439 仍能下载，林海仍可读。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 32.1～32.4 复核，3 项已验证、1 项修复复验。
