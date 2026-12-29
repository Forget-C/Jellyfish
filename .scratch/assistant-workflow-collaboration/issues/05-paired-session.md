# 05: 首交后延续会话

**What to build:** 通过标准界面首次或部分交付，在配对画布继续对话，未交付场次仍回原方案。（S11 用户故事 2、3、9、112）

**Blocked by:** 01

**Status:** ready-for-agent

**规格对照**　A-02

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 从未交付方案的对话出发，经标准入口分别做首次完整或部分交付，生成单一合法配对，首交成功可在 B 继续提问。
- [x] 对话连续且原任务和待确认项仍指向产生位置。未交付的专业工作可从 B 回原方案处理。
- [x] 重开两端按实际结果核对，交付不复制任务、不转移写权限或自动确认。配对共名不成为会话匹配依据。

## Comments

从 `25832a025` 复建，先后合入 `6b90a35c5` 和 `68f1d883d`。合成「雨夜」章经真实分析 Worker 和公开接口保存两场两镜。第二场摄影提问「只讨论机位」，方案助手调用 `load_canvas_skill` 加载 `shot-staging`。部分首交成功且画布会话快照返回 200 后，原浏览器等待原问题超时。补齐双向配对后，完整首交能在 B 接着问，原来的返回方案链接仍缺失，补齐入口并恢复两侧对话顺序。

复建使用无业务配置的独立工作树、Chrome、Node 24、回环 mysql:8.0.39 和本机受控文本提供方。设置 `CANVAS_TEST_PYTHON` 指向项目后端解释器，`CANVAS_BROWSER_MYSQL_STARTUP_MS=90000`，每条命令使用独立 `JELLYFISH_BROWSER_OUTPUT` 临时目录和 `CANVAS_BROWSER_DATABASE_URL` 回环地址，库名以 `jellyfish_check_` 开头。

```sh
node front/tests/planAssistant.mysql.mjs
node front/tests/planAssistant.mysql.mjs --open-goal
node front/tests/planAssistant.mysql.mjs --full
node front/tests/planAssistant.mysql.mjs --partial
pnpm --dir front run typecheck
(cd backend && python -m pytest -q tests/test_chat_sessions_api.py)
(cd backend && python -m pylint app)
git diff --check
```

合入 14 票后四条浏览器路径及 22 项会话测试通过，前端类型检查通过，合入 14 票前全量 Pylint 10.00/10。合入后另对两个助手文件单独执行 Pylint，在画布助手报告 6 项告警（表达式和返回分支复杂度、下标推断、未用 UTC），在集成头原文件上逐项复现，本票未修改相关代码。当前 shell 找不到 uv，直接使用项目虚拟环境；8000 属于主工作树，以本树 FastAPI TestClient 读取 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，去除生成器多余末尾空行。

完整与部分首交各只新增一个目标，独立页面重读首交回执分别含两镜和一镜，核对画布固定来源。另建同名章节画布无方案历史。B 的模型请求含原问答，`read_canvas` 成功，重开两端可读双方文字。部分交付从 B 打开原方案，选择尚未交付的第一场追问，提供方实收前轮画布回复；独立重读该方案场号及重开 B 的问答顺序一致。提供方完整、部分路径分别收到 4、5 次请求，未触发媒体调用。首交前 Worker 已在第一场生成待核对的摄影候选。交付前后任务列表不变，回到原方案后以同一任务编号重读，原方案目标、摄影专业、第一场和完整候选结果不变。方案没有自动采用，画布提问前后文档不变。

S01b 可按方案请求号、画布会话与轮次、技能加载及读取工具回执对照已有观测。只核实业务证据，未查 Trace、真实提供方质量、真实多账号间权限变化、运行中任务和交互审批。验证范围为本人已完成待采用的摄影候选，方案讨论仍使用原只读工具。未覆盖重置后的接续、跨窗口并发及 S10b 全链路。

本票自建 MySQL 容器、临时服务、测试目录、脚本与依赖软链接已清理。
