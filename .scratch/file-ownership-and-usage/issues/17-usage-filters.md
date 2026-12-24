# 17: 按使用状态筛选

**What to build:** 未使用筛选可含已核清的仅历史项，逐项标明且排除未知。（S12a 用户故事 14、25、26、27、32、51、72）

**Blocked by:** 16

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 E、I。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。

- [x] 对照只有归属、仅有历史、历史与真实使用并存三份文件，目录简要状态与重开后的使用详情一致。
- [x] 按「未使用」筛选时，已核清且无实际依赖的仅历史项可命中并保留标记。单独筛「仅历史使用」时排除没有历史和仍在使用的文件。
- [ ] 未核清、受限且不能给出完整结论、正在删除或已删除的文件不混入可用的未使用结果，不能通过筛选差值推知隐藏用途。
- [x] 移除或新增实际依赖后重新查询，命中与使用位置同步变化。筛选不解除保护，也不触发清理。

## Comments

- 从 `648a6f5b4` 起步，已确认祖先 `303f00319`，同步至 `49cbba5e7`。按规格已确认的 Chromium 和同一公开路径多客户端边界验收。隔离目录 `/private/tmp/s12a-env/t17.yQODPu`，MySQL 8.0.39 和 MinIO 容器 `9f6ec7d8712c`、`8a3a98248895`。首次 check 遇 MySQL 尚未就绪，重试核实回环 33217、39217、无外部数据挂载、合成库空且无桶后正式迁移建桶。受控后端 51217、Vite 41217。以下 node 命令均使用 stage.sh 对应变量，已停 Worker、服务和两容器。
- `node front/tests/fileFixedLocations.mysql.mjs` 首败 `14c9adfc` 返回 undefined。增加目录状态后 `f7da7303`、合并后 `46911502` 通过。普通归属命中未使用，增加未核清制作登记后状态未知，管理员及受限读者均不命中，删除仍为 409。
- `node front/tests/fileUsage.mysql.mjs` 首败 `7d0664cb` 返回 100 条，实际 101。改为分页前核实完整候选，按批次读取画布、任务和资产，保留具体制作登记与画布来源核实。普通列表只汇总当页。复验 `eefc15d7` 通过。补浏览器后 `7eb2d6a0` 预览名称误用扩展名，按公开文件名修正。合并态 `9166a561` 两入口预览及重开通过，101 份同名文件横跨三页无重漏。另一项目新增、解除演员图片后未使用总数 101→100→101，读者隐藏用途无筛选差值，原件字节不变，非法状态 422。
- 上述样本的独立可丢弃文件 `df3bfde6c7ae4c35aa3aa97427ea7fcd` 删除申请后不再命中，下载 410。运行 Worker 后再次公开查询仍无命中，详情 deleted=true、usage_count=null。公开响应合并了删除受理与实际删除，未单独证明清理完成，第三项保留未勾选。未覆盖真实多账号、全域授权、S12b 删除与故障恢复。
- `node front/tests/fileCanvas.mysql.mjs` 实际 Worker 与本地受控提供方。首败 `9bdb6402` 缺状态选择框。补两个目录共享选择和逐项标记，`18f05788`、合并后 `a800b6a1` 通过。再生成后 `ba712246df4559b38d8b7d0b30480b7c` 同时命中未使用、仅历史及画布交集，另存的 `a7ee7b5ac8345bb99bd60c9569a03a9f` 保留卡片且仅命中使用中。重开显示仅历史及一处，新增内容卡后原仅历史文件退出两项筛选，活动任务保护仍拒绝删除。合入 24 后 `node front/tests/fileAssetLocations.mysql.mjs` 样本 `c2f2e0f7` 两入口各 10 视口、双语、双主题共各 40 组预览与定位通过。
- 从隔离后端获取 OpenAPI，`pnpm --dir front run openapi:gen`，略过生成尾空行，最终接口与文件 cmp 一致。合入 25 后 `pnpm --dir front run typecheck` 通过。`uv run --no-sync pytest -q tests/test_*file*.py tests/test_*task*.py tests/test_generation_canvas_lifecycle.py tests/test_generation_canvas_images.py` 242 通过、25 跳过，1 项 PATCH 旧响应因新增空字段失败。改为未计算时省略，连接独立 MinIO 后 `JELLYFISH_TEST_STORAGE=1 uv run --no-sync pytest -q tests/test_*file*.py` 31 通过，2 项独立 MySQL 行锁测试跳过。`uv run --no-sync pylint app` 仅基线 projects.py:244 E1101、chapters/tasks.py:431 R0916。
