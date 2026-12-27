# 24: 实际参考与代号

**What to build:** 按具体输出、用途和顺序绑定，候选改名或重排不换源，待素材不编造代号。（S10a 用户故事 48、49、57）

**跨阶段依据**　S10a 直接前置为 S02b、S03，本票无阶段内前置。智能操作按实际使用核对 S02c 和已合入的 S02e，沿用 S02d 与 S12a 的权限及文件保护。独立试拍不等待正式方案。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开编辑、保存及预检入口验证，使用隔离 MySQL、文件存储和已核实的模型能力。对照有效输入与诊断，确定性操作不调用模型。

**规格对照**　D-04、D-05

- [ ] 用有序多图中的指定结果、同名素材和未采用候选对照，逐项核实来源输出、接收卡绑定、用途与顺序。
- [ ] 改变编辑代号、候选排序或名称，执行预览仍解析到同一具体结果。供应商代号只代表核实后的实际采用项。
- [ ] 已知来源与位置但未就绪时可保留等待绑定，来源未定只记交接要求。正文可准备，缺必需材料时不得提交。
- [ ] 使明确来源失效，定位正文或关联处并提供处理选择，不按同名、同号或最新结果换绑。

## Comments

S10a 部分联验。先前 ce14e69b3 修复待就绪设计引用占用供应商位置。追加 Chromium、MySQL 8.0.39 空库、隔离文件、TaskWorker 和受控提供方实测。首轮夹具未启用多图导致 provider_output_count_mismatch，已同步启动参数。两张同名上传图与有序多图结果经公开保存重排，编辑代号从 @图片3 到 @图片4，仍只采用原第 2 图。视频首帧实收字节、预检文件 ID 与重开一致。原对象不可读时首败为预检仍通过，修后画布 ebc73ca2da3f48278f7cd57115d95b76 定位 second 并阻断，改绑未到达的第 3 图也不替换。复验沿用 36 的本地环境，空库名以 jellyfish_check_s10a24 开头，设置 CANVAS_REFERENCE_ORDER=1 运行 front/tests/singleCard.mysql.mjs。

后端 images、video、carried_images、single_submit、selection、reference_cards 初跑 128 通过，7 项独立 MySQL 用例未设 URL 跳过，1 项容量测试仅有文件记录而无对象失败。补足该夹具并覆盖存储故障、恢复及预检后丢失，单项复验通过。Pylint 10/10。尚未验收手动重命名、未知来源交接和主体与首帧冲突决策。候选重排通过公开 API，浏览器执行预检、提交、重开。

S10a D-04、D-05 补验（ef27581c8）。复用上节 MySQL 命令和空库。首次预检已提示首帧跳过但仍显示普通「生成视频」，未纳入提交影响。修后 Chromium 在画布 6fc03de8c9ba42b690e192beff7138ea 手改来源卡名称，下一镜视频片段只填「等待上镜末帧，来源未定」，保存无关联生成项或连线。预检显示「首帧本次跳过」和「仍然生成视频」。实测用户返回画布、取消主体图片，保存重开后只剩原首帧绑定。受控视频请求仅发送第 2 图原字节。冲突返回前没有发出视频请求。该选择复用既有预检确认，不引入额外服务端确认凭证。演员或造型的身份、形象选择仍按 25 票单验。

同步集成后 node tests/generationCanvasVideoBindings.browser.mjs、pnpm --dir front run typecheck、RunPreview.tsx 的 ESLint 与差异检查通过。两个浏览器脚本原有各一处 no-empty 和共七条 no-console，未改动这些行。

全量回归补正。66ce6f5f2 全量首败含分镜时长 split、frame_pair，分镜范围三项，普通输入两项、MCP 输入一项、助手回执 sqlite-free-after 一项。另在设计草稿 empty、duplicate 复现相同阻断。原分镜帧使用租户不接受的 frames/，其余用例只有文件登记或上传后未留存对象。测试改用 files/frames/ 与隔离存储中的合成 PNG。模拟未配置存储时首败 RuntimeError，修后只在读取元数据处转为 REFERENCE_STORAGE_UNAVAILABLE，预检不发令牌。明确丢失与预检后丢失仍分别阻断预检和提交。

隔离 SQLite 下复验 backend 中 pytest -q --tb=short -rs tests/directing/test_storyboard_{model_planning,scope,media}.py tests/test_canvas_{generation_inputs,mcp_generation_inputs,assistant_recovery_api}.py tests/test_generation_canvas_{images,single_submit,design_bindings}.py，分三批合计 98 通过，7 项需独立 MySQL URL 未跑。Pylint app 10/10。全量状态以集成检查记录为准。
