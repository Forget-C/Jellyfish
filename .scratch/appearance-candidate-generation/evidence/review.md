# 固定基线审查修复

审查范围从 `c6c03dfda98eb5a2594cc6912771f5c2681490a0` 到 51 票集成点 `b9cd7ce91ee420b714bb4629a5099049bb86e1ba`。在独立工作树按[首图环境](01.md)使用本机受控提供方、隔离 MySQL 和文件目录、真实 Worker 和 Chrome。审查前的[逐票同版验收](51.md)及各票首验均保留。

```sh
bash .scratch/appearance-candidate-generation/evidence/run.sh appearanceArchive appearanceExisting appearanceGroup appearanceProgress appearancePartial appearanceLocal appearanceDelivery
```

## Standards

1. [已有文件](../../../front/tests/appearanceExisting.mysql.mjs)在项目和资产库选图、输入姓名。首验 Esc 丢失输入，等不到「继续编辑」。改用共享退出确认。复验 Esc、返回和抽屉外点击均可继续编辑，姓名保持，主动放弃不新增正式位置，重新选择后才建档。全程零图零文。
2. [跨批选择](../../../front/tests/appearanceGroup.mysql.mjs)只选一张、未填写姓名时返回，首验同样没有保护。现在按未完成的实际选择编号判定，不因单图或重读不全丢掉选择。复验单图可继续编辑，选两张再撤一张后刷新能找回第一张，撤销最后一张后没有其他编辑则清除暂存。项目 b49b1a99-c0d6-4c10-9b61-29661e84e074 三批五图最终明确选四张，仅一位演员、四个成员，五图零文。
3. [管理规范](../../../docs/development/standards/management-ui.md)与[项目页面规范](../../../docs/development/standards/project-internal-ui.md)已区分建档前候选和已有目标补图。抽屉与暂存复用同一范围核对，选图键解析与编码同处，旧格式不变。外貌任务共用生成契约的目标集合，项目和库仍分别核权。受控旅程改为按行输出 JSON 记录，保留任务、原件与实收依据。

## Spec

1. [远端归档](../../../front/tests/appearanceArchive.mysql.mjs)从项目演员页智能创建，default 租户 artist。原任务 a5ea99f22a134fe39f04d080452a4313 收到 HTTP 200、image/png、36 字节截断内容，首验没有归档失败提示。现于登记前读回存储原件，核对大小、可用摘要与解码结果，失败不得采用。复验 ce20e6c78dd249878243ef147d633bc5 无正式输出，后继 48bf81905611452bb8a8861a4ec2b335 按原号取回，文件 5bc198c5841c557b90608c48617770ec 的摘要与远端完整图片一致。
2. [提供方公开轮询契约](../../../backend/tests/services/test_media_provider.py)首验匹配的可灵图片明确失败却抛出 ProviderDataError。改为返回失败观察，沿用现有终态和单张重试。浏览器任务 29bd1f47038d4fd7a62a88fff434b9c3 收到其他编号的失败仍不允许重试，接口 409。任务 92bafeb593194568b6dfa2e92fa174ac 原号明确失败，手动重试后继 1d1fa11050f842b4912daeb09f2ed018 成功归档。未改视频异常处理。
3. 修正首次登记后，归档后继 83c4839b0758401cb1759b5ddea5dd7e 仍被损坏留存阻断。复验另在写入存储但丢失回执后破坏临时对象头部。原任务 e15247ff8e7e423e820b5b85fb84bd83 未登记文件，后继 b9d5c1b4123548ba99c8d58152e2ada6 取回原图登记 2aaf9cddb5065d6f9cc7983686072afb。两种损坏各只收到一次创建、两次原号查询和两次下载。仅明确损坏或缺失的留存可跳过，存储访问故障、资格核对失败仍停止。未清理任何实际数据。

## 验证

- 上述七组串行通过。同步无远端编号时按实际留存恢复，部分成功只有明确失败项重试，刷新后失效草稿保持，指定补图仍按原主体和原目标交付。保留 Vite 嵌套样式、动态导入和 Node 弃用警告。
- 后端 15 份文件共 172 项通过。范围为 test_task_worker_access、services/test_task_{files,queries,service,worker}、services/test_media_{execution,execution_config,provider}、core/integrations/test_kling_adapters、test_kling_canvas_recovery、test_remote_media_task_events、test_image_task_services、test_studio_files_service、test_actor_image_parameters_api、test_image_source_assets_api。通过 `-k 'not mysql'` 排除两项，另由集成全量核对。Pylint 10.00/10。TestClient 读取 /openapi.json 为 200，与 front/openapi.json 字节一致。无新增迁移或公开字段。
- 前端 typecheck、lint:check、外貌旅程 ESLint 和 git diff --check 通过。全量 lint 原有 4 错 10 警，按文件、级别和规则与固定基线逐项一致。沙箱前端单测首轮 37 项失败，含回环监听及 Chromium 启动被拒，另行放行本机回环与浏览器后串行复验 149/149 通过。
- 归档前新增一次资格核对。[撤权旅程](../../../front/tests/appearanceAccess.mysql.mjs)分别在登记前、交付前暂停。任务 284793ac183d4c498e9c407751130927 首次暂停时无输出，第二次看到原件 9a26c5db0c3e5df28387ef9b6a5eb91f 后撤权，终态 task_access_denied，原件保留、正式使用为零。按前述脚本传入 `appearanceAccess appearanceArchive` 可复验。
- 末轮归档旅程实收创建 9 次、查询 14 次、下载 12 次、文字 0 次。含本次新增的两组损坏、错号失败和明确失败后主动单张重试。与[第 45 票](45.md)实收口径分开，保留其原始记录。
