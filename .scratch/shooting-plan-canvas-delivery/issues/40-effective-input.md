# 40: 创作依据与实际输入变化

**What to build:** 按实际使用关系展示变化，改后段声音不碰起始图，原成果仍能追到原输入。（S09b 用户故事 15、44、64、87、88）

**Blocked by:** 15, 38

**Status:** ready-for-agent

**验收边界**　真实浏览器经公开 API、隔离后端、数据库及文件存储使用核定成果，核对前后真实对应、输入、历史与使用关系。交付零模型和媒体生成请求，供应商制作实收另验。

**规格对照**　C-07、G-05、G-06

- [ ] 仅改变摄影说明，再改变实际参考、动态文字或参数，分别展示创作依据变化与实际生成输入变化。
- [ ] 只改第三声后声音时定位到使用该要求的后段，不将起始图和无关前段列为需要改写的对象。
- [ ] 从实际受影响的镜头查看生成卡、已有结果与当时输入，旧素材仍可用，历史和验收报告不改写。
- [ ] 普通设计变动不自动拼入现有正文。明确例外及改回原值后重新计算实际影响，不触发新的编写或制作。

## Comments

- 基点 cf3d7721a，快进 6418993a4，实施 9c48c140d，03f2b4bae 合入 c51065bc6。最初联验夹具把章节分析送入视觉验收端，改为分别走受控入口。首败为镜头摄影预览看不到实际后段成果 47938d88。补对应后发现声音动态输入已改，已发布视频的 `basis_current` 仍为真。保留该消费语义，另按结果集比较运行时和当前的生成依据。镜头详情按结果集回查原输入，预览仅将实际动态引用列入输入影响。
- `bash /private/tmp/s09b40.sh front/tests/planShot.browser.mjs --input-impact` 通过，37540/38540，隔离 MySQL 8.0.39、文件目录、Worker、受控端与真实浏览器。合成章节 6d9b6f44，人工方案 3c8d949d 修订 9，交付画布 d642ec27 修订 1，镜头卡 714ff2c3。交付前后任务和受控请求无增量。样本修订 2 仅后段 4eb1927a 显式引用共同提示词「第三声后只留风声」，受控运行 bebc3fb9 产出测试片 dd0a1da5。验收报告 586be564 明示音轨未核验，无实际验收执行。准备完成时任务 2，受控视频提交 1，验收请求 0。
- 浏览器改摄影及局部例外至修订 3、4，例外覆盖的摄影变更预览显示无影响。改第三声后声音时仅列后段，起始图 aae2e96b 和前段 46bd824a 未列入，选择保留原文取消该处输入影响。更新动态要求至修订 5，独立会话重开核对原文、原参考和新状态，已看经典深色、雾蓝纯色及 390px 雾蓝微渐变截图。还原至修订 6。公开接口修改及还原时长、参考 404d6594 与 1d97340b 至修订 10，每次独立重读比对。历史、原片下载字节、文件使用、报告均未改写。操作前后任务和受控端请求无增量。未验证真实供应商实收、音轨或模型质量，未观测用量未知。
- 隔离 FastAPI TestClient 导出 OpenAPI，仅 CanvasSnapshot 新增可选字段，执行 `pnpm --dir front run openapi:gen`。后端 `.venv/bin/python -m pytest -q tests/test_generation_canvas_api.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_video.py tests/test_generation_canvas_reference_save.py tests/test_generation_canvas_saved_media.py -k 'not mysql'` 198 通过、9 排除，`uv run pylint app` 10.00。前端改动的 ESLint、typecheck、git diff --check、独立 SQLite 的 designChanges.browser.mjs 和 Chrome 的 workbenchUi.browser.mjs 通过。单例实测约 70 MB，100 项套件可能超过本轮 6 GB 预算，未运行整套。保留 Vite CSS 嵌套、动态导入及 Node 弃用提示。合入 07 仅涉及其他进度页、对应测试及独立词条，复核合并词条和类型。
