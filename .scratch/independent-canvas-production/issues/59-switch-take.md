# 59: 切换正式拍法

**What to build:** 试看与正式切换分开，核对替代范围、衔接和选片，保留可切回的原安排。（S10a 用户故事 24、108、110、149）

**Blocked by:** 56

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　H-06

- [ ] 为当前与备选拍法分别留用不同素材。临时试看备选不改变正式拍法、呈现顺序和已保存选片。
- [ ] 切换整镜或连续多段前列出替代范围、接点和直接影响，范围交叉不明时先处理，取消后原决定保留。
- [ ] 正式切换后按新拍法读取有效位置，原拍法及各自选片仍在。切回、整体撤销和重开后均可核对，不重发制作。

## S10a 正式拍法补验

- 56 已有独立选片、重开与保护证据。沿用本票公开保存、Chrome、隔离 MySQL 与文件边界。能核对接点、正式顺序、选片、撤销及未外发，不能替代跨主体撤权、真实费用或后续播放器的连续播放验证。
- 契约 01d0799a5 在 ShotAlternative 增加可选 `is_official`，省略即沿用原拍法，例如 `{"alternative_id":"night","replaces":["B","C"],"is_official":true,"production_positions":[{"position_id":"E","purpose":"segment"}]}`。无迁移。同步 OpenAPI 和生成客户端，合入 845c55dde 时从 app.openapi() 重新导出，断言只变动 ShotAlternative。实现 fe0e7a6ac 在「画布成果 → 镜头选片」核对后切换，生成控制默认范围与正式顺序共用 officialPositions。
- 整镜和多段首次保存均为 422。修后 backend 下 python -m pytest -q tests/test_generation_canvas_shot_productions.py 为 20 过、2 项缺 MySQL 跳过。按 56 的空环境流程用独立 MySQL 8.0.39 随机库 jellyfish_check_s10a59api_随机后缀迁移至 c08023000001，再用 python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_shot_productions.py 为 22 通过，覆盖重复正式选择与交叉替代拒绝。
- 沿用 56 独立 MySQL、Chrome、Node 24、ffmpeg、临时存储和只读依赖配置，每轮新建 jellyfish_check_s10a59_随机后缀，端口 29359、28359，运行 node front/tests/shotOfficial.browser.mjs。首败缺「切换为备选 1」。修后 940ebba91b205853a93561fa49cb560c、合入 845c55dde 后 9db40ee5967e5fe489c468799db208e4 通过。红蓝视频独立选片，试看和取消不变，B、C 替换为 E 后重开读取 A、E、D，切回再撤销保持双边选择，实收零次。两轮 pnpm --dir front run typecheck 通过。backend 下 python -m pylint app 退出 8，task_service.py:1433 的 R0916 源自 accf1d7064，已交集成处理。
- 保留原验收项。整镜仅测公开 API，未逐项复验跨设备、撤权与并发、直接删除保护、生成控制批选、多布局及连播。真实语义与费用未知。
