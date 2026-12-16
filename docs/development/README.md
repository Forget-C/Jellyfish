# Jellyfish 开发文档

从[本地开发指南](guides/local-development.md)启动开发环境。产品操作见[官网文档](../../site/content/docs/_index.md)。

## 规范

- [开发规范](standards/development.md)
- [文档规范](standards/documentation.md)
- [全站前端交互规范](standards/frontend-interactions.md)
- [首页与项目列表前端规范](standards/home-project-ui.md)
- [项目内部页前端规范](standards/project-internal-ui.md)
- [管理页面前端规范](standards/management-ui.md)
- [媒体文件展示规范](standards/media-files-ui.md)
- [实验室前端规范](standards/experiment-lab-ui.md)
- [工作台前端设计标准](standards/workbench-design.md)
- [提交规范](standards/commit-convention.md)
- [代码审查来源索引](standards/review-sources.md)

## 设计

- [章节划分与历史设计](design/chapter-and-scene-versions.md)
- [章节画布创建方案](design/chapter-canvas-creation.md)
- [场次工作台与共同画布设计](design/shared-canvas-workbench.md)
- [对象参考卡片与资源选用设计](design/scene-object-resource-selection.md)
- [生成画布首版检查项目录](design/generation-canvas-check-catalog.md)
- [可灵音视频参考与双桶存储方案](design/kling-media-reference-storage.md)
- [ComfyUI 多结果与局部执行调研](design/research/comfyui-canvas-research.md)

## 架构

- [项目结构](architecture/project-structure.md)
- [前端基础布局](architecture/frontend-layout.md)
- [章节划分架构](architecture/chapter-division.md)
- [场次工作台架构](architecture/directing-foundation.md)
- [场次固定记录与文件保护](architecture/directing-fixed-records.md)
- [资产图片管理架构](architecture/asset-image-management.md)
- [生成画布架构与执行边界](architecture/generation-canvas.md)
- [生成实验室架构](architecture/generation-labs.md)
- [LLM 默认模型解析](architecture/llm-default-model-resolution.md)
- [任务执行架构](architecture/task-execution.md)
- [数据库迁移与系统种子](architecture/database-migrations.md)

## 决策记录

- [独立生成画布的边界与连接契约](adr/0001-independent-generation-canvas.md)
- [生成画布的组件与协议边界](adr/0002-generation-canvas-protocol-boundaries.md)
- [生成画布检查卡的范围与职责](adr/0003-generation-canvas-check-cards.md)
- [声音设计与生成职责](adr/0004-sound-design-and-generation-responsibilities.md)
- [场次工作台与自由生成共享画布基础](adr/0005-shared-canvas-foundation.md)
- [项目角色身份与共享资产复用](adr/0006-project-character-and-shared-assets.md)
- [项目专属资源与独立入库副本（已实施，部分规则由 ADR 0008 调整）](adr/0007-project-resource-ownership-and-library-copies.md)
- [图片来源资源与独立项目导入](adr/0008-image-source-resources-and-project-imports.md)
- [场次对象身份引用与生产用图分离](adr/0009-scene-object-resource-references.md)
- [生成画布独立归属与场次隔离](adr/0010-independent-canvas-ownership.md)
- [原文异常修复与补充解释的边界](adr/0011-chapter-source-explanations.md)
- [分镜生成前拍摄准备的归属与固定采用（历史决策）](adr/0012-pre-generation-shooting-preparation.md)
- [拍摄解释按章节原文版本维护](adr/0013-chapter-shooting-explanations.md)
- [退役旧场次版本 HTTP 接口](adr/0014-retire-scene-version-api.md)
- [自由画布与分镜画布共用 Deep Agents 助手](adr/0015-canvas-assistant-harness.md)
- [双画布助手的专业技能与批量修改提案](adr/0016-canvas-assistant-skills-and-change-proposals.md)
- [实验室与画布助手共用交互会话协议](adr/0017-interaction-session-protocol.md)
- [画布能力协议与独立审批](adr/0018-canvas-capabilities-and-approval.md)
- [通过 MCP 暴露统一画布协议](adr/0019-unified-canvas-mcp.md)
- [模型供应商协议与能力声明](adr/0020-model-provider-protocol.md)
- [实验室多模态聊天与单模态试模](adr/0021-experiment-chat-and-model-trials.md)
- [画布媒体处理卡的输出与采用](adr/0022-canvas-media-processing-cards.md)
- [共享聊天 harness 记录工具调用与技能加载](adr/0023-shared-chat-call-events.md)
- [共享 harness 提供模型可见的执行预算](adr/0024-shared-harness-execution-budgets.md)
- [退役旧生产计划 HTTP 接口](adr/0025-retire-legacy-production-plan-api.md)
- [新建分镜画布的任务内确认与首次应用](adr/0026-interactive-storyboard-creation.md)
- [共享聊天 harness 的上下文与会话生命周期](adr/0027-chat-context-and-session-lifecycle.md)
- [一次性 Agent 的调用与后台任务协议（已实施）](adr/0028-one-shot-agent-task-protocol.md)
- [画布视频参数提交与参考素材省略（已实施）](adr/0029-canvas-video-parameter-submission.md)
- [画布视频生成与编辑共用卡片（已实施）](adr/0030-unify-canvas-video-card.md)
- [场次划分随章节画布交付](adr/0031-chapter-canvas-storyboard-ownership.md)
- [章节分镜的创作依据与执行授权](adr/0032-storyboard-draft-authorization.md)
- [分开维护提示词创作依据与动态引用（部分规则由 ADR 0038 调整）](adr/0033-canvas-prompt-sources.md)
- [画布验收独立于生成输入与助手会话（部分规则由 ADR 0038 调整）](adr/0034-canvas-acceptance.md)
- [章节画布按已确认的故事身份自动整合（已实施）](adr/0035-storyboard-identity-consolidation.md)
- [章节分镜在首次确认划分时保留视频模型的初始选择（已实施）](adr/0036-storyboard-target-video-model.md)
- [分镜流程草稿按创作者的操作分别保存生成依据（已确认，待实施）](adr/0037-storyboard-input-ownership.md)
- [画布验收由用户通过验收卡手动发起（已实施，部分规则由 ADR 0039 调整）](adr/0038-manual-canvas-acceptance.md)
- [验收卡围绕当前材料发起检查（已实施）](adr/0039-current-canvas-acceptance.md)
- [智能划分识别跨场承接，批量发起单独授权（已实施）](adr/0040-storyboard-continuity.md)
- [分镜规划与视频调用分别核对模型条件（已实施）](adr/0041-storyboard-video-planning.md)
- [故事身份独立于具体场次对象和采用顺序（已实施）](adr/0042-storyboard-identity-ownership.md)
- [对象确认后直接作为本场分镜设计依据（已确认，待实施）](adr/0043-storyboard-object-confirmation.md)
- [同一故事身份按形象分别交付对象卡（已确认，待实施）](adr/0044-storyboard-object-appearances.md)
- [场次与非叙事说明共同覆盖章节原文（已确认，待实施）](adr/0045-storyboard-source-coverage.md)
- [智能整理按剧情证据判断故事身份（已确认，待实施）](adr/0046-storyboard-semantic-grouping.md)
- [拍摄解释按来源决定何时生效（已确认，待实施）](adr/0047-storyboard-shooting-note-sources.md)
- [重新整理已有对象时分别保护确认与归属决定（已确认，待实施）](adr/0048-storyboard-regrouping.md)
- [章节分镜由 Worker 编排任务，Agent 在预算内检查与修正（已确认，待实施）](adr/0049-storyboard-agent-execution.md)
- [全章理解随分镜流程草稿复用，按当前剧情限制呈现（已确认，待实施）](adr/0050-storyboard-chapter-understanding.md)
- [智能整理按预演效果修正，按人工决定的实际范围保护（已确认，待实施）](adr/0051-storyboard-organization-preview.md)
- [保留分镜草案局部修复，补漏确认与续修分别授权（已确认，待实施）](adr/0052-storyboard-draft-repair.md)
- [章节分镜升级时一次性清理不兼容的开发期数据（已确认，待实施）](adr/0053-storyboard-development-data-retirement.md)

## 开发与维护指南

- [本地开发](guides/local-development.md)
- [贡献指南](guides/contributing.md)
- [前端说明](guides/frontend.md)
- [后端说明](guides/backend.md)
- [OpenAPI](guides/openapi.md)
- [LLM 供应商注册与扩展](guides/llm-provider-registration.md)
- [运行与排查异步任务](guides/task-operations.md)
- [数据库升级与回退](guides/database-upgrade.md)
- [站点维护](../../site/README.md)

## 技术参考

- [接口与 OpenAPI](reference/api.md)
- [数据模型](reference/data-model.md)
- [环境变量](reference/env.md)
- [六部门专业输出契约](reference/six-department-contracts.md)

## 技能配置

- [任务系统](../agents/issue-tracker.md)
- [分诊标签](../agents/triage-labels.md)
- [领域文档位置](../agents/domain.md)
