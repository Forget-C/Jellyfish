# 43: 多用途参考与模式冲突

**What to build:** 保留首尾帧、主体和普通参考的不同用途，互斥、超量或换模式交人选择。（S09a 用户故事 73、80、94、95）

**Blocked by:** 38, 40

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-04、E-07

- [ ] 同一原件给两位参与者使用，仅在同图、同用途、同处理且模型允许时共用一次输入，仍可分别查到两处指向。
- [ ] 把同图改作首帧、尾帧、主体和普通参考或分别设不同处理，保留各自位置和顺序，不能按文件名统一去重。
- [ ] 给出主体与首尾帧互斥、数量超限或模式变化的组合，逐处列出保留、调整或换模式的影响，不擅自丢弃选择。
- [ ] 用户取消后原配置仍在。换模或选择后只复查相关用途，确定不合法的技术输入不能标为可提交。

## Comments

### 实施与验收（38、40 已集成，基于 da9b8d3c1 复验）

沿用 F-04、E-07 和故事 73、80、94、95 的确认边界。真实浏览器观察切换、撤销与窄屏重开，公开 API 与业务契约检查回执、重读和非法组合，控制服务请求计数检查增量。单看页面不能验证外发，API 不能验证取消操作。

1. 通过。两位参与者选同一上传原件和同用途，普通参考一次输入保留两处 sources。原件、参与位置及用途按本镜固定图复核，同一输入只有一种处理。共用需主动指定，检查有效模式和图片额度，不按文件名合并。
2. 通过。同一图按普通参考、主体、首尾帧顺次保存，重读首帧原图和尾帧裁切右手两项顺序。处理为制作要求，未实际裁图。
3. 通过。主体与首帧互斥、错误原件、普通参考 8 项超过实际上限 7 均返回 422，重读保持原值。换模式保留图片选择并指出应有用途，拆段后两段处理不同禁止直接合并。
4. 已验取消、重开和改模式后重新指定，手动路径没有提交媒体入口。换模型复用 38 的逐段能力检查，12 项后端测试包含混用换模，尚未联验同图在不同真实供应商之间切换。原件更换后旧位置只保留原选择，重新保存需复核。外部交付与实际执行未验。

独立契约 890704e01 在 backend/app/schemas/studio/shooting_plans.py 新增可省略的 VideoPosition.image_inputs，例 [{"file_id":"f","role":"reference","treatment":"原图","sources":[{"participant_id":"player0"},{"participant_id":"player1"}]}]。旧位置仍可只列 references。无迁移。backend 下 tests.simplification_baseline.workload(iter([])) 访问隔离 /openapi.json 写完 front/openapi.json 后根目录 pnpm --dir front run openapi:gen，清理生成器空行。同步 48 后重取解决 OpenAPI 冲突。最终对比集成仅 VideoPosition、VideoImageInput、VideoImageSource 三个 schema 变化。同步 49、42 时保留各自端口、用途及两位参与者断言。

首败为公开 API 422 extra image_inputs。加入契约后 viduq2 不支持普通参考，改用实际适配器声明支持各用途的合成 viduq3-turbo。互斥请求曾成功写入，67a43f901 校验后拒绝。测试过程另有并行生成触发 Vite 重载超时、合并标记语法错误、42 的第二人原先未选图断言及用途文字变化、模型实际上限 7 高于试配 2，逐项纠正。浏览器首次缺输入用途控件、取消按钮空格匹配失败，拆段不同处理仍可合并，前端 eqeqeq 首检失败。0d8b08fd4 复验通过。

无项目 .env，Python 3.12.7、Node 24.22.1、pnpm 10.34.10。同会话依赖副本，重建可用 backend 内 uv sync --offline --frozen 和根目录 pnpm --dir front install --offline --frozen-lockfile。根目录空闲 37143、38143 运行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --uses。隔离 SQLite、测试存储、分析后手写递接镜、上传同图并指定双方、直配后核对共用与反例、取消和按模式改用、拆段取消、桌面与窄屏重读。章 aa5105e1、方案 80817c09、镜 21114f86 修订 6，任务、画布、分析、导演和媒体请求无增量。既有 Vite 警告，测试端口已释放，12 个浏览器临时目录已清理。backend 内 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_model_changes.py tests/directing/test_plan_video.py 12 过，.venv/bin/python -m pylint --persistent=no app/services/chapters/plan_video.py app/schemas/studio/shooting_plans.py 10 分。front 内 pnpm run typecheck 与 pnpm exec eslint src/pages/aiStudio/chapter/components/{ShotVideo,VideoImages,SegmentEditor}.tsx 通过。未跑全量、MySQL、视频正对照或真实模型，真实语义和费用未验，未观测用量未知。

### 同步 44 后复验

a68f06da2 合入集成 63369e842，保留承接和图片两项合并禁用条件，复用 VideoPosition 的 validation 模式。重新从隔离 API 取契约并生成，去除空行后与已合并客户端一致，对比集成仍仅三项 schema。上述后端命令追加 tests/agent_validation/test_plan_margin.py 共 14 过，两模块 pylint 10，前端三文件 ESLint 和 typecheck 过。--uses 重跑章 f1594979、方案 c204607e、镜 dac6759f 修订 6 通过，临时目录已清理。未单跑 --bridge。
