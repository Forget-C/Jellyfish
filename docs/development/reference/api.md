# 接口与 OpenAPI

后端默认提供 `/docs` 交互式接口说明与 `/openapi.json` 机器可读契约。实际路径、参数和响应以当前工作区后端导出的 OpenAPI 为准。

| 路由范围 | 用途 |
| --- | --- |
| `/health` | 健康检查 |
| `/api/v1/studio` | 项目、章节、场次、资产、文件、实验室与生成画布 |
| `/api/v1/film` | 通用任务查询、状态、结果和取消 |
| `/api/v1/text` | 原文检查、修复与精简任务 |
| `/api/v1/llm` | 模型与供应商配置 |

画布 MCP 在开关开启且配置了密钥时通过 `/mcp` 提供 Streamable HTTP。客户端连接后通过 `tools/list` 发现自由画布工具。接入和密钥轮换见[画布 MCP 使用指南](../../../site/content/docs/tools/generation-canvas.md#从-mcp-客户端连接画布)。

前端统一使用 `front/src/services/generated` 客户端。接口契约变化时按 [OpenAPI 同步指南](../guides/openapi.md)操作。状态语义见[任务执行架构](../architecture/task-execution.md)。

人物画像、场景、道具和服装分析通过 `POST /api/v1/studio/entities/{entity_type}/{entity_id}/analysis/tasks` 创建任务。路径指定已存在的资产，提交内容可包含编辑器尚未保存的描述。任务结果返回已校验的候选及证据。演员图片生成参数使用 `/api/v1/film/tasks/asset-images/{entity_type}/{entity_id}/{image_id}/parameters`。

正式章节通过 `POST /api/v1/studio/chapters/{chapter_id}/analysis/tasks` 分析原文。新建及未保存的改稿通过 `POST /api/v1/studio/chapters/drafts/analysis/tasks` 提交草稿 UUID、项目、可选的原章节 ID 和分析依据。任务按草稿隔离，完成时只返回成果。创建或保存章节时通过 `draft_analysis` 携带草稿和任务 ID，服务端核对归属、依据和分类后归档。

原文精简通过 `POST /api/v1/text/simplification/tasks` 提交 `script_text` 和 `request_id`。可选的 `chapter_id` 用于关联已保存章节及查询活跃任务。以同一请求标识和原文重发可取回原任务。精简正文、摘要和原文版本 `source_version` 可通过通用任务结果接口读取。

对已终结且保有执行依据的章节精简任务，可调用 `POST /api/v1/studio/chapters/{chapter_id}/simplification/tasks/{task_id}/retry` 创建关联任务。请求仅携带 `request_id`，重复请求返回同一个子任务。任务状态和结果中的 `retry_of_task_id` 指向原任务。

原文一致性检查和修复分别通过 `POST /api/v1/text/consistency-check/tasks` 和 `POST /api/v1/text/optimization/tasks` 创建。可选的 `chapter_id` 用于关联已保存章节。检查结果包含本次原文版本，修复以匹配的检查依据和用户选择的范围为准。检查结果与修复稿通过通用任务结果接口读取。

工作台的创建入口相对于 `/api/v1/studio/projects/{project_id}/directing/chapters/{chapter_id}`。

| 操作 | 创建入口 | 业务结果 |
| --- | --- | --- |
| 章节划场 | `POST /division/tasks` | `GET /division/analyses/{task_id}` |
| 整章拍摄检查 | `POST /shooting-checks/tasks` | `GET /shooting-checks/{task_id}` |
| 场次对象提取 | `POST /sequences/{sequence_id}/objects/extractions/tasks` | `GET /sequences/{sequence_id}/objects/extractions/{task_id}/candidate` |
| 已保存分镜连续性检查 | `POST /sequences/{sequence_id}/canvases/{canvas_id}/continuity-check/tasks` | `GET /sequences/{sequence_id}/storyboards/{task_id}` |

以上入口返回通用任务回执。任务 ID 可用于通用结果及对应的业务候选、报告和历史记录。旧创建路径和迁移范围见 [ADR 0028](../adr/0028-one-shot-agent-task-protocol.md)。

## 任务 SSE

`GET /api/v1/film/tasks/{task_id}/events` 返回任务的公开事件流。任务详情和状态提供 `supported_events`。事件的 `id` 是该任务内的游标，重连可传 `cursor` 查询参数或 `Last-Event-ID` 请求头。收到终态后可立即读取该任务的 `result`。

## 画布选模与运行

以下路径以 `/api/v1/studio/generation-canvases` 为前缀。

| 路径 | 查询或操作 |
| --- | --- |
| `GET /model-options` | 按必填 `category`、可选 `q` 和明确用途 `purpose` 查询可用模型摘要。传入上页 `next_cursor` 可继续读取，`page_size` 默认为 24。 |
| `GET /models/{model_id}/capability` | 按 ID 核对已绑定或默认型号。可用时返回完整模型有效能力，不可用时以 `unavailable_reason` 说明原因。 |
| `POST /{canvas_id}/precheck` | 编译保存后的单卡实际输入。成功预检可取得十分钟有效的 `preview_token`。项目画布指定 `project_id`。 |
| `POST /{canvas_id}/runs` | 以 `request_id` 和 `preview_token` 受理单卡运行。受理后继续使用当时绑定的输入和供应商配置。 |

提交时服务端重新核对当时的修订、输入、供应商配置和本次操作的有效能力。过期或变化返回 HTTP 409 和 `data.code = PREVIEW_STALE`。能力变化时 `data.target` 提供 `card_id`、定位路径 `path` 及发生变化的 `capability`，可用它定位模型选择、参考采用或输出参数。重新预检仍使用保留的画布内容。相同 `request_id` 和正文可以重放已受理回执，改用同一身份提交不同正文返回 `IDEMPOTENCY_CONFLICT`。卡片被活动运行占用时返回 `RUN_SCOPE_BUSY`。上游输出失效在预检中报告为 `INPUT_STALE`。
