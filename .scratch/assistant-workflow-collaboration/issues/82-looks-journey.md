# 82: 双来源造型到建议采用

**What to build:** 两路造型分别完成换图、助手提交、选片、衔接检查和多报告优化，核对授权终点。（S11 用户故事 34、62、73、77、79、80、119、120）

**Blocked by:** 41, 51, 53, 54

**Status:** ready-for-agent

**规格对照**　L-03

**验收边界**　接收 S10b 第 72～77 票中对应的 S09b 实际配对画布与制作成果，缺相应成果时本路径待验。同版真实浏览器经公开 API、隔离 MySQL、存储、实际 Worker 与助手运行。事前固定动作清单、终点及禁止行为，逐步独立重读。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 在 S10b 实际成果中分别走候选建档与跨项目引入，标准入口只换局部替身，助手提交前核准目标、用途和顺序，提交后查回并核对实收。
- [x] 每一路单独完成授权提交、选片、普通审看与正式验收，核对具体位置、版本、材料顺序及衔接证据。
- [x] 跨报告只用选定问题及正确目标。应用优化后停止，保留不通过仍可选用的分支，未追加授权的制作与验收实收均为零。

## Comments

### L-03 双来源连续验收

基于 76f314944。核对 41 的实际局部换图、51 的衔接历史、53 的目标改稿和 54 的不通过选片。沿 S10b 74 各从空库准备一次，不借用其他旅程结果。只换窗右，保留窗左和翻窗替身。每路预定一次图片编辑，助手分别预检两张视频卡，人逐次确认生成，查回后选窗边。首帧普通审看不建报告，另行授权单验及衔接各一次。重选不通过版后只改窗边手势，禁止再制作或重验。

Node 24.22.1、Chrome、ffmpeg、实际 Worker、Deep Agents、受控本地服务和隔离存储。mysql:8.0.39 临时容器仅回环，候选端口 27401，跨项目 27411，前端和 API 各用后续两个端口。每轮新建私有 TMPDIR、JELLYFISH_BROWSER_OUTPUT，设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000 和 CANVAS_BROWSER_DATABASE_URL 指向当轮空库 jellyfish_check_s10b74_s11i82_加独立后缀。分别执行

```sh
node front/tests/planCastingDelivery.mysql.mjs --casting-journey --assistant-casting --looks-journey
node front/tests/planCastingDelivery.mysql.mjs --casting-journey --assistant-casting --looks-journey --library
```

- 首次隔离副本 Playwright 相对链接失效，仅修副本。候选首轮 8e112740 单验返回 422，脚本按衔接预览取了顶层 basis_hash，修为单验取 basis.basis_hash。跨项目 0f9d9266 到待批时误查首次推理中的报告号，改查 read_canvas 工具返回后的第二次收件。查库时报告 results 首项为空，tasks 无 snapshot 列，改按报告 _tasks 关联任务 result 核对。
- 候选后缀 1798539384_76308，画布 3958a7d6，窗左、窗右图 5df36bd3、d684c866。窗边和翻窗运行 bfefea20、c31e4f55，选片 733ea221。单验报告 79e5018a 对任务 93a45b67，衔接 e61daf1d 对 649c37fb。人工审批来源 5c30b849，目标 c6e899a1，库中七项任务成功。
- 跨项目后缀 1798539429_78018，画布 8d179d4f，窗左、窗右图 de2cba2a、6a4d4202。窗边和翻窗运行 1e3a45d3、9bd745af，选片 98d7bdcc。单验报告 82ff5cfb 对任务 e8b50689，衔接 b8d71d9e 对 02183459。人工审批来源 80d5723f，目标 1b5e6049，库中六项任务成功。
- 两路均退出 0。各分析一次，候选另建档出图一次。实收核对双主体 left、right 顺序及原图字节，翻窗仅一张阿武普通参考。每路方案助手两次推理，首帧审看三次含 footage-review，改稿三次含 read_canvas 和 preview_canvas_changes。单验两项不符合，衔接风险，证据分别取前段 2000–3000、后段 0–1000 毫秒。取消选片后均重新选回同一版。只带入接表手势，未带花纹、衔接报告号或其建议。人工批准后 canvas-edit-worker 在第 17 版仅追加「右手接表」。重开核对全部卡片、两份报告、任务及实收，未新增制作和验收。
- 视频请求五秒，受控提供方返回三秒同色合成片，衔接顺序以运行号和观察范围核对，不能凭颜色区分两段。普通审看仅上传选片原件抽出的第一帧，未判断连续动作、音轨或真实模型质量。三份脚本 node --check 及 git diff --check 通过，保留 Vite CSS、动态导入和 Node 弃用提示。S01b 可按上述画布、运行、报告及审批来源查回，不读 Trace。无任务接口、模型、迁移或 OpenAPI 变更。
