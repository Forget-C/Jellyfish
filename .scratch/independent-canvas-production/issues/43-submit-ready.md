# 43: 确认就绪子集

**What to build:** 一次确认后逐卡受理，实质变化重核，未就绪不排队，部分失败不回滚。（S10a 用户故事 69、70、71、72、73、75）

**Blocked by:** 37, 42

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker，使用本地受控提供方。逐卡比对预检、适配后实收、运行回执、实际文件及重开结果。

**规格对照**　E-05、E-06、E-08

- [ ] 在三图、八秒视频、待承接五秒视频的范围中明确只确认就绪项，后端一次接收确认范围，逐卡独立受理，无需等待全部结果。
- [ ] 实收为两次运行、三张图与八秒视频，后段无任务。只在已确认范围执行，某项失败不回滚其他已受理项。
- [ ] 预检后分别更名、移动及改变参考、模型、权限或能力。仅实质变化重核相应项，旧授权不扩大，不重复索要无关确认。
- [ ] 逐项查回受理、受阻、输入过期、占用及待核实结果，保留未提交原因，不为等待项安排自动补交。

## Comments

- 37 单卡受理与 42 选择预检已接入。复用已确认的公开 HTTP、真实浏览器、隔离 MySQL、临时文件存储、实际 Worker 和受控媒体实收边界。仅看受理会漏掉实际送出数量、归档和下载失败，仅看成功任务会漏掉部分拒绝、响应丢失及重发。未使用真实项目、提供方或外部密钥。
- 独立契约提交 f4c5312ee。在原画布路径下增加 POST /run-selection，例如 [{"card_id":"sun","request_id":"r1","preview_token":"t1"}]。每项含 card_id、status、receipt、message。调用方仅提交具备预检凭据的已核对项。原单卡 /runs 和 /run-receipt 保留，未增加迁移。合并 0aef8ec91 后从当前隔离工作树 FastAPI 导出 OpenAPI，逐项对照集成分支确认只增加这一条路径和三个类型。生成客户端沿用 pnpm --dir front run openapi:gen，未保留无关空行改写。
- 公开接口首败 404。新增后端用例 test_run_selection_preserves_accepted_items_and_rechecks_material_changes 验证空范围、重复卡和请求、令牌与卡不符、跨修订更名和另一卡改正文、重复查询受理、占用。先运行 backend 下 pytest -q tests/test_generation_canvas_{runs,shot_productions,images}.py tests/test_canvas_mcp_generation_runs.py，92 通过、13 跳过。合入 20 后仅按制作身份与位置核对归属，不以编辑辅助值判定授权过期。pytest -q tests/test_generation_canvas_runs.py tests/test_generation_canvas_shot_productions.py -k 'run_selection or production' 为 19 通过、2 跳过。位置坐标由浏览器另存。
- 浏览器首轮缺提交动作，等待响应至页面关闭。第二轮实收 n=3 和 duration=8，图片成功，视频归档失败。原夹具将字符串 1 当作视频文件路径，改由 ffmpeg 生成八秒合成片。第三轮画布 df430d3141315b2fbbfa5726fd96bd0e 通过。先保留已有单次运行，再确认日光、前段两项，后段无任务。两项均为晴空，gpt-image-1 1024x1024 三图，viduq2 16:9 720p 八秒，重开后两项成功，三个 PNG 下载及视频逐字节比对通过。
- 重放使用独占临时 MySQL 8.0.39，库名 jellyfish_check_s10a43_加随机后缀。清空外部配置环境，按 42 设置 CANVAS_BROWSER_DATABASE_URL、CANVAS_TEST_PYTHON 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，保证 ffmpeg、浏览器可用及 19341、18341 空闲，运行 node front/tests/productionDrawer.browser.mjs。
- 合并后第四轮 1c0b38d658f7510ea1ff13038712ee1b 通过。真实提交完成后 Playwright 中断浏览器回包，重开手动核实两份原回执，范围请求仍仅一次，保留后段未提交原因。实际实收、文件和成功节点同第三轮。前端 typecheck 与改动组件 ESLint 通过。隔离临时 MySQL 容器均已停止。
- 尚未对范围入口逐个注入换参考、换模型、撤权、能力变化、拖动和跨窗口并发。只保留最近一次范围结果，回执为空时仍待核实。实际费用、外部语义与生产对象存储未验证。保留原验收框。
