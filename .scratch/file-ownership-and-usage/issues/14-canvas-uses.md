# 14: 画布卡片与当前输出

**What to build:** 定位内容卡、已采用输入及全部当前输出，排除仅连线和预览。（S12a 用户故事 28、33、34、35、36、42）

**Blocked by:** 06

**Status:** ready-for-agent

**验收边界**　对照规格浏览器路径 C、D。从实际业务入口经真实浏览器、公开 API、隔离后端、MySQL 和隔离文件存储核对。涉及生成时使用实际 Worker 和本地受控提供方。

- [x] 在项目画布中按一组可区分的多项结果逐份核对当前输出，切换预览不改变在用范围。
- [x] 将旧结果另存到内容卡或供下游明确采用，再生成新一轮。旧图按真实位置保留，能定位相应章节、画布和具体卡片。
- [x] 对照仅连线、浏览候选、历史使用和已保存输入。独立位置分别计数，重复登记同一位置不多算。
- [x] 同一文件在其他画布仍在用时，当前画布的「卡片在用」只表达本画布的状态，不据此给出全局删除结论。

## Comments

- 基线 `6a2d8b119`，已核对 `303f00319` 祖先。隔离目录 `/private/tmp/s12a-env/t14.JiIpMc`，MySQL 8.0.39 与 MinIO 分别为 `c63ea0bf2cad`、`9a35c66d02d6`。核对回环 33214、39214、匿名卷、空库与无桶，正式迁移、建桶后启动受控主体 51214、Vite 41214 和实际 Worker。按 `backend/tests/support/file_media_access.py` 配置并运行 `node front/tests/fileCanvas.mysql.mjs`，用公开业务入口和本地受控提供方。
- 首败 `81f11f9b` 文件详情未返回位置，复用画布实时用途，逐章核对读取资格，按画布、卡片和用途列明。样本 `c07817c0` 两份当前输出在切换预览前后均定位生成卡。样本 `beabe07e` 普通文件加入乙被历史登记误挡，`c4e7c7d3` 另存后又被内容登记误挡。仅允许有独立普通来源并可核实实际项目画布内容或任务输入输出的登记，保留专属、未知和删除保护。样本 `d99efa88` 文件预览缺卡片入口，补共享用途及卡片定位。受控提供方图片输入原断言误按二进制请求核验，按实际 JSON 数据地址解码后比较字节。
- 复验 `05827b99`，画布 `7424c94b254758e0b2b6b24aac6d8d01` 的红图 `5e68fc23` 另存卡 `6f385a49`，再生成后仍从两处文件预览进入并核对原图。蓝图 `c600519d` 在来源画布仅有历史，另一画布 `ca7bccc0` 保存重放仍为两处。浏览连线候选保持两处，明确采用并重开为三处，实际 Worker 只发蓝图，取消后仍有任务历史但回到两处。普通原件跨项目加入和重试、乙只读隐藏甲位置、异租户 404 均符合预期。无全局删除推断。
- 51214 抓取 OpenAPI 并用 `pnpm --dir front run openapi:gen` 生成，排除无关尾空行。首轮 typecheck 通过，`node front/tests/fileGeneration.mysql.mjs` 样本 `1789d5e6` 通过。后端 `uv run --no-sync pytest -q tests/test_*file*.py` 22 通过、11 跳过，隔离存储补跑文件访问 9 通过，2 个需独立 MySQL 行锁的用例跳过。Pylint 既有 projects.py:244 E1101、chapters/tasks.py:431 R0916。未验证真实账号、真机、所有媒体和完整跨域删除。跨领域汇总与失效位置恢复由 16 和 23 联验。
- 同步 11 基线 `c13a0ca93` 后合并两类位置、重启服务并重新抓取契约生成客户端。合并态 `node front/tests/fileCanvas.mysql.mjs` 样本 `de693fb0` 通过，画布 `de429419` 的内容卡 `2bde786e` 从两处文件预览按 Enter 新开并读回原图 `0a84238c`，关闭后原入口仍可见。另一画布 `34529a2e` 使用原件 `fcb62142`，实际 /images/edits 输入仅蓝图，取消采用后只剩两张内容卡。加入第三个项目成功。再挂演员 `8ba97a01` 后两组用途共存，加入第四个项目返回 403。
- 同一混合用途样本在 `front.02i0hI/layout.mjs` 用 Chromium 逐组切换十视口、双语和两种雾蓝主题，两入口各 40 组均核对两条内容卡链接可达、弹框无横溢，结果见 `layout.log`。不替代全目录矩阵及真机。合并态 `pnpm --dir front run typecheck` 通过，文件 pytest 与隔离存储补跑结果同上，`uv run --no-sync pylint app` 退出 10，仍只有上述两个基线问题。
- 合并态回归 `node front/tests/fileJoin.mysql.mjs` 样本 `e467bc5f` 通过，包括专属、未知用途、撤权、并发加入与 40 组加入布局。`node front/tests/fileGeneration.mysql.mjs` 样本 `3f4c208a` 通过。对比集成基线，公开路径不变，契约仅新增 FileCanvasLocation 和修改 FileDetailRead。
