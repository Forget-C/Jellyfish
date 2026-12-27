# 双线审查修复与复验

起点 9b9d61898。沿用已确认的维护 CLI、真实浏览器、公开 API、隔离 MySQL、文件下载及受控 Worker 边界。未接实际数据库、对象存储或模型。原分母、失败与结构退出阻断维持。

## 复建

按 [01](01.md) 提取旧版 b9ef6511d，复制当前测试服务，用 Node 24.22.1 和当前后端依赖。每个场景使用新建的空库和单独的输出目录，目录须为规范绝对路径。MySQL 8.0.39 以 tmpfs 运行，增加 --innodb-flush-log-at-trx-commit=2 和 --sync-binlog=0，等待 180000 毫秒。先核实端口空闲，按下表替换 01 的容器名、端口、库名和 env -i 的附加变量及脚本。旧版走公开操作制样，停服后按旧树模型补记 3ea8191c814b，再正式升级至 c08023000001。复用 01 的退出清理。

| 依据 | 容器 / MySQL 端口 | 库名后缀（前缀 jellyfish_check_s05a5_rf_） | 脚本（front/tests）和变量 | 页面 / API / 代理 |
| --- | --- | --- | --- | --- |
| [35](35.md) | jellyfish-s05a5-rf / 26591 | empty | unknownRole.mysql.mjs CHECK_EMPTY=1 | 28435 / 29435 |
| [39](39.md) | jellyfish-s05a5-rf2 / 26592 | interrupt | characterInventory.mysql.mjs CHECK_LAST_USE=1 CHECK_INTERRUPT=1 | 25972 / 25973 / 25974 |
| [19](19.md) | jellyfish-s05a5-rf3 / 26593 | archive | legacyArchive.mysql.mjs | 28719 / 29719 |
| [30](30.md) | jellyfish-s05a5-rf3 / 26593 | recovery | characterInventory.mysql.mjs CHECK_RECOVERY=1 | 25431 / 25432 |

## 审查首败与处理

1. 有图 LEFT 成员在旧版提交手写背景指令。升级盘点首败为 candidate，预期 review。现在有图和空槽都检查人工设置，存在更强依赖时保留 blocked。仅公开 prompt_overrides 字段名，禁止输出正文，独立核验上传摘要后申请计划也须拒绝。
2. 中断首轮旧服务进程在本轮代码切换中加载了不同版本的模块，入库 500。重启重建后一次导航等待 15 秒超时，放宽该页面导航为 60 秒。随后真实复现恢复后沿用批准、换路径得到新备份 interrupt.json.new，断言 Missing expected rejection。现按 [31](31.md) 和 [39](39.md) 将解除和恢复分别绑定动作、操作者、计划摘要与规范绝对路径。依赖维护方保留私有独占备份，不提供跨备份丢失的永久执行台账。新增同一请求原路径重用、旧批准换路径拒绝和新批准换路径成功再恢复。
3. 计划 loss 首败仅称事务内移除。现在计划说明正式提交的成员、角度默认关系或空槽损失，演练全量回滚，提交后独立批准并核对备份及当前使用才可恢复。计划摘要随内容变化，旧计划须重新核准。
4. 补交确认弹窗首败仅有原目标、原件和角度未定。现在明示原槽位、保留原视角、仅填入未变化空槽及可能的主图和默认图后果。浏览器再核对原槽编号、视角、数量与归档原件。
5. [图片管理架构](../../../docs/development/architecture/asset-image-management.md) 已按发布器区分普通演员追加与旧演员原槽条件更新。
6. 解除读回和恢复试插共用计划、行摘要校验与时间字段还原，分别核对批准。上述中断回归覆盖两处调用。
7. 前后端各集中一次图片来源首次确认判断。复用 [09](09.md) 普通新建和已保存草稿、未确认演员的公开回归，保留来源缺省草稿按自主创建处理。纯重构与说明按现有行为和文档核对，不虚构首败。

## 局部验证

在 backend 的无项目环境变量进程运行下列检查。首次确认相关六文件 143 通过、4 跳过，未将跳过项计为通过。前端执行 pnpm --dir front run typecheck 通过。

```sh
.venv/bin/python -m pytest -q tests/test_prompt_access.py tests/test_project_resource_ownership_api.py tests/test_image_source_assets_api.py tests/test_view_defaults_api.py tests/directing/test_retired_routes.py tests/test_studio_actor_visual_style.py --disable-warnings
uv run --no-sync pylint app
```

四项 MySQL 旅程均退出 0。35 有图与无图手写均保留，只有干净空槽解除，重启后复核通过。39 两个核权点中断均回滚，恢复后旧批准重用原路径及更换路径均退出 2，原请求换新路径批准成功并可再恢复。最后按 32 复核 2e3c42c2、11240fba、ab78a85c 各为 unused、in_use、history，下载分别 4258、4255、4253 字节。19 子任务 3e73bc27 的原槽补交确认、幂等重放及另行采用通过。30 计划文本、独立批准、回滚和旧计划拒绝通过。30、39 核对零模型请求，19、35 的主动任务沿用受控服务原断言。

另按 [09](09.md) 使用重新创建的 jellyfish-s05a5-rf3，端口 26593，独立库 jellyfish_check_s05a5_rf_first 和 jellyfish_check_s05a5_rf_import。actorFirstConfirmation.mysql.mjs、legacyActorImport.mysql.mjs 都退出 0，首次确认、未确认与已确认原档导入、独立副本及零模型请求通过。后者沿用测试服务预置历史样本，不算旧版升级样本。

Pylint 10.00/10，front 下 pnpm exec eslint 对改动的 TSX 和 mjs 通过，git diff --check 通过。保留 CSS nesting、动态导入和 Node 弃用警告。同步批准格式的其他旅程（含竞态）本次局部验证未另跑。未改公开 API、迁移、真实权限或外部服务。未演练整机断电。
