# 64: 停止后续执行

**What to build:** 在已完成、在途和未开始并存时收回未用授权，重开或换入口也不自动重启。（S11 用户故事 93、97）

**Blocked by:** 44

**Status:** ready-for-agent

**规格对照**　I-03

**验收边界**　在真实浏览器和公开任务入口按原请求查回，隔离 MySQL、存储与实际 Worker 核对先后。分别记录停止、取消、已发、仍未知及新增实收。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 按同一次复杂请求准备第一项完成、第二项在途、第三项未开始，停止后续执行后准确列出三者结果与费用风险。
- [ ] 未用授权失效，换入口、重启或说「继续」不能启动第三项，第二项可单独查询或申请取消。
- [ ] 第一项仍可用，迟到查询不恢复未使用的授权，受控端实收没有第三项。

## Comments

从 76626002b 核对 44 已有按范围确认、逐项回执和费用未知的处理。其合格子集一起受理，不能证明仍有未用授权。因此 I-03 走已开放的同卡三版顺序授权，沿用原轮停止、逐版审批、单项任务和运行历史。d0612f3f9 调整多版生成中停止按钮和未提交版数、计费风险提示，1fb78f6a9 合入 0628fc8d8。S01b、S02g 沿用会话 stop/snapshot、生成回执、运行和原任务，未改任务读写、公共模型、迁移、Worker 或 OpenAPI，未读 Trace。

按 03 票的独立环境，仅合成文字“左手持伞”、本机受控提供方、隔离媒体目录、实际 Worker 和 Chrome。专用 MySQL 8.0.39 回环 33664，每次新建 jellyfish_check_s10b74_s11i64_ 加时间及进程号的空库。设置 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON、本树 backend 的 PYTHONPATH、独立 TMPDIR 和 JELLYFISH_BROWSER_OUTPUT、PLAYWRIGHT_CHANNEL=chrome、CANVAS_ASSISTANT_TEST_API_PORT=18464 和 CANVAS_ASSISTANT_TEST_WEB_PORT=19464。

- 运行 `CANVAS_ASSISTANT_STOP_VARIANTS=1 node front/tests/canvasAssistant.browser.mjs`。离线依赖初次注册被沙箱拦截，授权重试成功。首败画布 0fc97ba4 已完成第一版且受控端收到第二版，8 秒内找不到“停止后续执行”。保留既有 Vite 嵌套 CSS、动态导入和 Node 弃用警告。
- 修复后请求 f69a2d28-3fe6-45f2-9aa6-ba4dadf333c8 通过。停止回执列出未提交 1 版、授权失效、已受理可能计费和独立取消入口。未申请取消，第二版迟到完成。重启 Worker、刷新、说“继续”后原轮仍 stopped。MySQL 原轮数量 3、逐版审批 2，任务 04d12b14、2cd7b61b 均 succeeded，受控实收 2 次制作，第三版 0，验收报告 0。无结果未知，实际费用未知，未测真实账单。
- 合入后扩展并复验 64.1～64.3 通过。请求 120910cb-b871-46f9-8234-2230af282199 从助手切到标准历史单独查看第二版在途运行，放行后重启 Worker、重开、发送“继续”，再从历史查看第一版原文。原请求和两份运行一致，受控端两次制作，MySQL 状态 stopped、审批 2 份、任务 f687101a 和 21dbecd9 均 succeeded、验收报告 0。两轮 `pnpm --dir front run typecheck` 和 `git diff --check codex-s11-remaining` 通过。保留原勾选，未跑全工作台套件，不外推至未开放的组合编排。
