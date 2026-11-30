---
title: 退役旧生产计划 HTTP 接口
status: accepted
---

# 退役旧生产计划 HTTP 接口

本决策已实施。[ADR 0014](0014-retire-scene-version-api.md) 将旧生产计划接口留待另案评估。这组接口曾由旧版场次工作台调用，并在 v1.1.0 的 OpenAPI 中公开。经确认，项目自带的前端是唯一调用方。前端源码核查及项目概览、工作台管理、分镜画布和任务历史的浏览器请求核查均未发现调用，因此直接移除这 40 个 HTTP 操作，并按[生成流程](../guides/openapi.md)同步 OpenAPI 和前端生成客户端。

历史固定修订、Take 和文件引用继续按[固定记录契约](../architecture/directing-fixed-records.md)读写与保护，已受理任务沿用现行执行与交付规则。章节概览和划分预览仍读取已有制作记录，通用任务历史仍可展示旧任务。

## 退役范围

表中路径相对于 `/api/v1/studio/projects/{project_id}/directing`。共 12 个 GET、27 个 POST 和 1 个 PUT 操作。

| 方法 | 路径 |
| --- | --- |
| GET | `/video-models/{model_id}/reference-capabilities` |
| GET | `/sequences/{sequence_id}` |
| POST | `/sequences/{sequence_id}/sources/resolve` |
| POST | `/sequences/{sequence_id}/revisions` |
| POST | `/sequences/{sequence_id}/revisions/{revision_id}/confirm` |
| POST | `/sequences/{sequence_id}/design` |
| POST | `/sequences/{sequence_id}/design/apply` |
| POST | `/sequences/{sequence_id}/compile` |
| POST | `/sequences/{sequence_id}/prompts/{prompt_id}/review` |
| POST | `/sequences/{sequence_id}/review/apply` |
| POST | `/sequences/{sequence_id}/shoot` |
| PUT | `/sequences/{sequence_id}/takes/{take_id}` |
| GET | `/sequences/{sequence_id}/takes/{take_id}/media` |
| GET | `/sequences/{sequence_id}/takes/{take_id}/thumbnail` |
| POST | `/sequences/{sequence_id}/reviews/{review_id}/resolve` |
| GET | `/tasks/{task_id}` |
| GET | `/styles` |
| POST | `/styles` |
| POST | `/styles/{revision_id}/confirm` |
| POST | `/sequences/{sequence_id}/images` |
| GET | `/assets` |
| POST | `/sequences/{sequence_id}/assets` |
| POST | `/sequences/{sequence_id}/takes/{take_id}/frame` |
| POST | `/sequences/{sequence_id}/batches/prepare` |
| GET | `/sequences/{sequence_id}/batches` |
| POST | `/sequences/{sequence_id}/batches/{batch_id}/submit` |
| POST | `/sequences/{sequence_id}/regroup` |
| GET | `/sequences/{sequence_id}/continuity` |
| POST | `/sequences/{sequence_id}/cut-frames` |
| POST | `/sequences/{sequence_id}/seam-reviews` |
| GET | `/sequences/{sequence_id}/feedback` |
| POST | `/sequences/{sequence_id}/feedback` |
| POST | `/sequences/{sequence_id}/feedback/{revision_id}/confirm` |
| GET | `/sequences/{sequence_id}/ledger` |
| POST | `/sequences/{sequence_id}/knowledge/{revision_id}/style` |
| POST | `/sequences/{sequence_id}/repairs/{revision_id}/plan` |
| POST | `/sequences/{sequence_id}/review-revisions` |
| POST | `/sequences/{sequence_id}/review-revisions/apply` |
| GET | `/sequences/{sequence_id}/review-revisions/fields` |
| POST | `/sequences/{sequence_id}/review-revisions/preview` |

验收时逐条确认这 40 个操作已退出后端路由和 OpenAPI，生成客户端与更新后的契约一致。回归章节概览、场次工作台、分镜画布和任务历史。
