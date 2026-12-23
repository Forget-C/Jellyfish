# 环境变量

配置样例随代码维护，不在文档复制凭据。首次本地启动分别复制 `backend/.env.example`、`front/.env.example`；Compose 使用 `deploy/compose/.env.example`。

| 配置范围 | 变量 | 用途 |
| --- | --- | --- |
| 后端 | `DATABASE_URL` | MySQL 异步连接，迁移和运行需指向预期数据库 |
| 后端 | `CORS_ORIGINS` | 允许访问 API 的前端来源，逗号分隔 |
| 画布 MCP | `MCP_ENABLED`、`MCP_SECRET_KEY` | 开关默认开启。配置非空密钥后注册 `/mcp`，客户端以 Bearer 密钥访问该部署的全部自由画布。 |
| 对象存储 | `S3_ENDPOINT_URL`、`S3_REGION_NAME`、`S3_BUCKET_NAME`、`S3_BASE_PATH` | S3 兼容服务地址、区域、桶和对象前缀 |
| 孤儿对象扫描 | `S3_ORPHAN_CLEANUP_SCOPE` | 默认为空。仅当授权值与当前 Worker 的数据库和存储命名空间一致时才扫描。 |
| 对象存储 | `S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 后端连接内部桶所用的凭据 |
| 前端 | `VITE_BACKEND_URL` | 浏览器访问的后端地址 |
| 前端 | `VITE_USE_MOCK` | 本地真实联调使用 false |

供应商模型通过模型管理配置，已受理媒体任务使用冻结配置；修改密钥不回写旧任务。其他运行参数以配置定义和对应 `.env.example` 为准，不把样例默认凭据用于公开部署。

启动步骤见[本地开发](../guides/local-development.md)和 [Docker 部署](../../../site/content/docs/getting-started/docker.md)。

## 内部对象存储

直接运行后端时，在 `backend/.env` 中配置内部桶及后端可访问的 S3 端点。本机样例使用自带 RustFS 映射到宿主机的地址。

Compose 从部署用的 `.env` 读取共享凭据 `INTERNAL_STORAGE_ACCESS_KEY_ID` 和 `INTERNAL_STORAGE_SECRET_ACCESS_KEY`，分别映射到后端的 `S3_*` 凭据和自带 RustFS 的 `RUSTFS_*` 凭据。默认部署的后端通过容器网络访问 `http://rustfs:9000`。默认部署中，共享字段未设置时，依次兼容旧的 `S3_*`、`RUSTFS_*` 凭据。已有 S3 模式兼容旧的 `S3_*` 凭据。本地容器端口由 `RUSTFS_PORT` 和 `RUSTFS_CONSOLE_PORT` 设置。

采用已有 S3 服务时，按 Docker 部署说明加载外部 S3 覆盖文件。该模式要求显式设置端点、桶名及两项凭据。[使用已有的 S3 服务](../../../site/content/docs/getting-started/docker.md#使用已有的-s3-服务)

## 可灵素材交付桶

提交可灵视频参考或原片时，须配置与内部桶分开的私有交付桶。设置 `S3_EXTERNAL_BUCKET_NAME`，并按存储服务指定 `S3_EXTERNAL_ENDPOINT_URL`、`S3_EXTERNAL_REGION_NAME`、`S3_EXTERNAL_ADDRESSING_STYLE` 和 `S3_EXTERNAL_BASE_PATH`。外部签名使用公网可达的 S3 HTTPS 端点。使用显式凭据时，同时设置 `S3_EXTERNAL_ACCESS_KEY_ID` 和 `S3_EXTERNAL_SECRET_ACCESS_KEY`。缺少专用交付桶时，停止需要签名的提交。

交付桶驱动 `S3_EXTERNAL_DRIVER` 默认为 `s3`，使用 `If-None-Match: *` 条件上传。阿里云原生 OSS 设为 `oss`，配置与桶区域匹配的公网 HTTPS 区域端点和 `virtual` 寻址。北京区示例为 `https://oss-cn-beijing.aliyuncs.com`、`cn-beijing`。OSS 使用显式凭据，须能查询和读写交付对象，并授予 `oss:GetBucketVersioning`。仅创建副本前查询桶状态，确认 `Disabled` 才允许防覆盖写入。

Jellyfish 在部署前缀下按租户隔离，核实内容摘要后在租户内复用对象。外部桶的删除由部署者管理，应用不会连带删除内部原件。

## 启用孤儿对象扫描

扫描需要显式配置 `S3_ENDPOINT_URL`，数据库连接 URL 不带查询参数。先确认数据库独占配置的桶或前缀，再使用与目标 Worker 相同的环境生成授权值。宿主机在 `backend` 目录运行 `uv run python -m app.services.file_cleanup`。Compose 在原有命令参数后运行 `run --rm --no-deps backend .venv/bin/python -m app.services.file_cleanup`。

每个许可只覆盖一个租户的 `files/` 和 `generated/`。默认生成 `default` 租户许可。隔离部署指定其他租户时在命令末尾添加 `--tenant 租户标识`。确认该租户的文件和任务登记完整，再将输出填入 `S3_ORPHAN_CLEANUP_SCOPE` 并启动 Worker。旧许可仅在原数据库、存储端点、桶、前缀和上述目录未变时继续用于默认租户。

Worker 记录 `orphan_scan_paused` 时，按原因核查许可与部署范围（`unverified_scope`）、未归属的文件或任务（`incomplete_coverage`），或不匹配的目录游标（`cursor_scope_mismatch`）。切换范围先停 Worker，复核后用新许可启动，从首批重新扫描。

重建或恢复数据库前清空授权，即使连接地址和库名沿用原值。重新核对数据库与桶或前缀的归属后再启用。用户明确登记的删除继续按原流程处理。

隔离 MySQL 测试入口和审批重启回归会自动为测试进程配置随机存储前缀，并清空继承的扫描授权。
