# 63: 不可拆分的配套撤销

**What to build:** 当整组编辑无法合法恢复时预先说明并整体阻止，不改其他撤销记录。（S12b 用户故事 85）

**Blocked by:** 62

**Status:** ready-for-agent

**规格对照**　H-05

**验收边界**　真实浏览器经公开 API、隔离 MySQL 与私有对象存储，按窗口与主体分别核对暂存、正式保存、文件状态及重开结果，后台删除走实际 Worker。只用隔离的一次性合成样本，涉及模型或媒体请求仅限本地受控提供方。文件管理自身生成请求须为零。

- [x] 准备必须整组恢复才合法的配套操作，其中一个必需原件已主动删除。撤销前说明缺项、范围及无法恢复原因。
- [x] 阻止整组无效写入，不留下部分连线、选片或悬空引用，不清空其他撤销历史。
- [x] 对照仍能合法恢复空卡的操作可继续，重开后两类决定各自保持，均未重建永久删除的原件。

## Comments

### H-05 固定用图与来源卡一起撤销

- 前置 62 已合入 2dc396e21。复核 t62.DmhdS5 的删卡、Worker 删除、恢复空卡、重做和重选证据，本票复跑同一对照。测试前核对既定边界，以 Chromium 两个上下文编辑、删除，独立 API 会话重读正式文档及文件，reader 再核不可见性。空 MySQL、一次性私有 MinIO、实际 Worker、合成 PNG 和本机受控提供方。
- Node 24，按 [隔离测试装配](../../../backend/tests/support/file_media_access.py) 配置 SYNTH_GRANTS、S12A_FRONT、S12A_API，MySQL、MinIO、API、Vite 分别使用回环端口 33263、39263、51263、41263，另起 backend 的 python -m app.task_worker。根目录依次运行 `node front/tests/fileCardUndo.mysql.mjs --paired` 和 `node front/tests/fileCardUndo.mysql.mjs`。本机一次性装配用 `bash /private/tmp/jf12-launch 63 bash -ec 'node front/tests/fileCardUndo.mysql.mjs --paired && node front/tests/fileCardUndo.mysql.mjs'`。
- 首次直接启动脚本无执行位，改用 bash。t63.V9h2c2 画布 b5bf6ae4 的图片卡与人物参考卡一起删除，原件 9e7153df 主动删除后撤销，旧逻辑恢复了带失效绑定的文档，PUT 返回 422，整组提示等待超时。6e24a1bcf 将固定用图纳入去重核查，发现缺件即提示关联卡及原因，保留文档、布局和历史位置。
- t63.cK9dGX 在独立文字卡恢复时立即核对重做按钮未通过。增加旁注并等待按钮可用后，t63.vPR8RD 整组阻止和独立重做通过，重开等文字卡超时。独立编辑改为每步等待正式保存并经公开 API 重读。
- S01b、S02g.2 交接。复用文件详情 GET，未新增持久引用、任务字段、公共模型、迁移或 OpenAPI 变更。观测待核，业务不读取 Trace。切换任务表后复跑两种模式。配套样本是固定采用具体图片的命名参考卡和来源连线，不计入 S09b 交付或 S10b 正式选片分母。
- 同步 01db18336 后 t63.K9bsIf 双模式通过。画布 fbf9c9ce 配套撤销前提示林渡缺图，无 PUT、正式修订不变。独立文字卡可重做及再撤销，重开仅两张文字卡，连线为空，无原件 83b44b0a。对照 5bbc7554 恢复空卡、重做、再撤销、主动重选与重开通过。两份旧件均 deleted，下载 410，reader 404，各自生成实收 0。typecheck 通过，定向 ESLint 零错误，两条既有测试日志警告。
