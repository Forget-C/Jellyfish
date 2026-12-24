# 23: 生成实收与批次依据

**What to build:** 逐批核对参考内容、用途、顺序及人选，重读历史时保留当时的配置。（S05a 用户故事 26、42、44、52、53、54、58）

**Blocked by:** 12, 14, 15, 22

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。涉及生成时使用实际 Worker 和本地受控图片提供方，对照实收、任务回执和图片重读。按样本已知图像内容核对，不用模型质量评分。对照规格样本 D、F。

- [x] 用能区分的档案照、主体、服装和眼镜图片准备同一造型的两批生成，两次改变人选或参考。逐批对照最终请求、实际收到的图片内容及顺序、用途、角度、制作要求与适用参数。
- [x] 从保存的图片和任务查回当时的实际演员与来源，核对当前默认演员、临时参考和已保存参考的区别。后续换演员、改要求或换默认图不会改写已经提交的内容。
- [x] 预览后改变输入或使文件失效，在实际提交时重新核实。原有预览不允许越权或悄悄换图，失败时不外发无效输入，保留可修正内容。
- [x] 比较两批生成图与上传图，上传图不带虚构的生成参数。只用实际收到的请求和公开可查记录作证，不能从现有默认配置反推历史。

## Comments

第 23 票基于 b8291a5c6。4a6a89ca4 增加本次演员和生成记录，91ce84b82 合入 42297ec80 并重新生成契约，94e10f6de 补验在途换默认图。没有新增迁移。仅明确选择本项目演员才在任务与生成成员保存当时姓名、身份与档案来源。私有任务读取权控制生成输入，上传不补生成信息。

- 首轮浏览器等待「本次演员 · 未选角」超时，公开接口有效演员被拒为 422 extra_forbidden。补选择和归属核实后复验通过，库中与不存在演员仍拒绝。首轮结果已发布但找不到「本图生成记录」，增加任务与图片双入口。复验时同一提示词匹配到隐藏预览和历史正文，收紧断言至生成记录弹窗后通过。
- Node 24.22.1、Python 3.12.7、MySQL 8.0.39，15123、18123、33123，按 03 的环境变量运行 front/tests/lookBatch.mysql.mjs，每轮独立 jellyfish_check_s05a23_ 空库、存储、真实 Worker 与浏览器。末轮角色 3942ad17-89c6-4087-b8dd-9e92730bdc6a，工装套 4a2e4013-ae29-4b36-9a1d-5c3bae901af8。首批从角色详情选江涛，预览后让眼镜文件不可用，提交返回 400，保留雪夜要求，实收零次。恢复后任务 14c947cd8cd64d56856f0eefcc0306d3 用蓝色档案、大衣、眼镜，下载发布文件 f2c1d8f9959f516181eeb2dd27d8f1b5 宽 72。第二批公开接口明确选吴凡，用黄色演员主体、眼镜、大衣和金色背景，任务 1e333eb3797a46018d937e15fa5c7c3d 发布文件 7b2341a040fd59b49684d89dc2bf10b5 宽 64。
- 两批受控提供方 /images/edits 仅实收两次，逐张比对 PNG 字节与顺序、用途、正面、要求、预览全文、gpt-image-1 和 n=1。第二批在途换角、改名、改要求和切换紫色档案主图及视角默认后重开，原任务、演员及选图未变，套别保存参考未被临时参考覆盖。三图仅两个生成记录入口，上传成员无演员。
- TestClient 读取本树 /openapi.json 后 pnpm --dir front run openapi:gen，清除生成器多余末尾空行。pnpm --dir front run typecheck 通过。复用只读依赖，uv run --no-sync pytest -q 运行 test_asset_task_access、test_task_worker_access、test_asset_access_api、test_structured_asset_prompts、test_asset_image_runtime_credentials、test_image_source_assets_api、test_prompt_access、test_asset_analysis_tasks 共 103 通过、3 跳过。合并后定妆任务用例和两批浏览器复验通过。uv run --no-sync pylint app 仅留原有 schemas/studio/projects.py:244 E1101 与 services/chapters/tasks.py:431 R0916。alembic heads 唯一头 e1dd0433ab17。未运行全量或第 41 票同版验收。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 23.1～23.4 复核，4 项已验证。
