# 56: 按位置独立选片

**What to build:** 明确选用、替换或取消具体图片和完整视频，备选分开，撤销不影响其他使用。（S10a 用户故事 89、107、108、109、111、149）

**Blocked by:** 13, 54

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　H-01、H-04、H-06

- [ ] 在同一位置的多卡、外部及多图历史中明确选用、改用、取消。每种拍法每个位置至多一份正式选择，只有一个结果也不代选。
- [ ] 起始、结束、关键和静态图选择具体图片位置，视频保留完整原件。正式选择与当前输出、临时试看和验收状态分别展示。
- [ ] 同一文件用于多个位置和不同拍法时，只改变指定位置。普通选片不变更下游输入、配置或当前输出。
- [ ] 分别撤销重做及跨设备重读，核实每处文件使用独立保护，无自动提帧、外发、建卡或删文件。

## S10a 位置选片回归

- 复用 13 制作位置关联与 54 受理历史。沿用本票浏览器、公开 API、隔离 MySQL 和原件下载边界，能核实选片、重开与保护，不能据此认定跨主体撤权、真实提供方费用或验收结论。
- bdfa85f5b 为可选契约。原文档省略 `selection`，外部图示例为 `{"card_id":"photo","file_id":"f","modality":"image"}`，生成图另含 `"run_id":"r","position":2`。使用空环境导入当前 app.openapi() 导出并运行 openapi:gen，语义差异仅 ShotProductionPosition、ShotSelection。无迁移。业务实现 ebd01abee 按受理位置核实来源，选片登记独立保护。
- 初跑异步历史未加载，预期四条实得零条。先等首条可见再断言原数量，复跑首败为找不到「镜头选片」。首次类型检查提示卡片类型未收窄到含 file_id，补属性校验后 pnpm --dir front run typecheck 通过。独立工作树虚拟环境入口复用现有 Python，backend 下 python -m pylint app 退出 0，10.00/10，沙箱无法写全局统计缓存。
- backend 下 python -m pytest -q -rs tests/test_generation_canvas_saved_media.py tests/test_generation_canvas_shot_productions.py 为 26 通过、2 项缺独立 MySQL 环境跳过。同图双位置登记、移除来源、单独取消、错误用途及伪造来源拒绝通过。另启独占 MySQL 8.0.39 随机库 jellyfish_check_s10a56api_随机后缀，设置 JELLYFISH_TEST_MYSQL_URL，python -m tests.isolated_mysql migrate 至 c08023000001 后以同一模块执行 pytest -q tests/test_generation_canvas_shot_productions.py，20 项通过，包含此前跳过的两项。
- 复用 54 的 Node 24、Chrome、ffmpeg、隔离环境变量及独占临时 MySQL 流程，随机库 jellyfish_check_s10a56_随机后缀，端口 29356、28356。运行 node front/tests/shotResultHistory.browser.mjs。合入 2b519ab30 后画布 ba6f66cd2144500495fdce246b93aff5 通过，移卡删卡后选第三图，另一浏览器上下文重读，换为外部图、取消、撤销和重做。备选整镜视频解除来源卡后下载字节一致，删除返回 409。提供方仅收到 sun、moon、trial 三次请求。已停止测试容器并清理本轮浏览器目录。
- 保留原验收项。未实测撤权接管、并发、多页历史、生成视频和下游已采用引用组合、结束图及静态图逐项、验收状态并列和多布局。真实模型语义与费用未知。
