# 73: 同轮累计与委派限制

**What to build:** 核对活跃 300 秒、每轮四项委派及必要预留，等答和换入口不虚耗或刷新额度。（S11 用户故事 38、98、99）

**Blocked by:** 16, 57

**Status:** ready-for-agent

**规格对照**　J-05

**验收边界**　经原公开入口、隔离 MySQL 与文件存储，使用独立窗口或获准会话控制操作顺序。后台走实际 Worker，逐次核对决定、调用、实收及重读，串行不能代签并发。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 核对同轮累计活跃时间不超过 300 秒，最多四项专项委派，更严限制先行。对照多个场次、独立任务与长流程的各自范围。
- [ ] 规划、工具内推理、委派、压缩、补全和必要复核按实际计量，排队、等答及释放执行权后的依赖等待不虚耗活跃时间。
- [ ] 换入口、重领及续答保留同一目标的适用累计和必要预留，纯程序查回不虚增推理，不套用章节分析固定请求数。

## Comments

从 5606ca452 复核 16 的真实专项委派、57 的待答与独立摄影任务。只扩展自由画布浏览器验收。首败为旧脚本续答后直接给终稿，缺第七笔的四项上限反馈，原轮只有六笔实收。改让受控主助手续答后申请新编号、新问题的第五项分镜，核对下一笔确为主助手收到拒绝。未改生产上限或执行机制。

沿用 16 的隔离准备，MySQL 8.0.39 专属容器 jf11-73，回环 33673，空库 jellyfish_check_s10b74_s11i73_1798534931_11590，独立临时媒体和输出。Node 24.22.1、Chrome、18681/17681，合成视频、本机受控提供方。设置 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON、JELLYFISH_BROWSER_OUTPUT，后端聚焦测试按 S02e.6 第 10、35、40 票使用隔离 SQLite、独立 HOME 和 TMPDIR。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_ATTACHMENT_ONLY=specialists node front/tests/canvasAssistantMedia.browser.mjs
node --check front/tests/canvasAssistantSpecialists.mjs
pnpm --dir front run typecheck
git diff --check
cd backend
python -m pytest -q tests/test_canvas_assistant_{media_api,api,skills_api,structure_api}.py tests/agent_execution/test_{plan,activity}.py tests/test_chat_sessions_api.py -k 'delegated_review or last_canvas_request or registered_specialists or skill or review_converts or charges_one_dispatch or (write_canvas_from_chat and nested) or activity or canvas_deadline or creative_question_resumes or budget_question or specialist_batches or slow_canvas_turn'
```

画布 85971202，原轮 016ec8f6，两笔独立实收会合才放行，另有一笔依赖设计。待答前实收五笔，刷新后仍用 1 秒、余 299 秒、已暂停。原题选择远景后，第五项被拒，原四项两成功、一失败、一阻断未变。全轮主助手四笔、专项三笔。新一轮 75dd2336 补绿色视频，专项一次成功，改名重试被阻断，主助手三笔。刷新和查回无额外实收，画布未变。MySQL 独立读取 canvas_assistant_turns.execution_progress，调用成功与操作结算请求均为 7、4，预占请求均零。受控端未报完整用量，输出仍占 196608、131072，不能按实费结清。

浏览器、Node 语法、前端类型、差异检查通过。保留既有 CSS 嵌套、动态导入及 Node 弃用提示。后端 82 项通过，含原轮 80 秒、等答 1800 秒、接续余 220 秒与累计 300 秒中断，299 秒对照、收紧请求额度保护审看及前置、排队及释放后等待、独立任务计时规则。时钟边界和必要预留属于受控测试，未在 MySQL 浏览器等待 300 秒。57 仅证明独立摄影 Worker 受理及查回。跨场长流程、换入口重领时全链预留以及压缩、补全、工具推理和复核逐笔联合对账未签收，待对应真实入口联验，未以单轮抵算。S01b 沿用原轮、工具及外发结算观测，判定未读 Trace；S02g 无新增任务读写、模型、迁移或 OpenAPI。
