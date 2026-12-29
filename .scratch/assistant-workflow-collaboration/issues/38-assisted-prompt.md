# 38: 智能编写和候选返回

**What to build:** 让助手按指定设计智能编写，等候时新写的内容保留，候选回到原生成卡。（S11 用户故事 28、57、58、105）

**Blocked by:** 15, 35

**Status:** ready-for-agent

**规格对照**　E-06

**验收边界**　从真实方案或画布经公开 API、隔离 MySQL 与存储核对，智能工作沿用实际 Agent、Skill 和工具，后台走实际 Worker。区分讨论、业务写入和制作请求。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 明确选用智能编写后核对实际发送的镜头设计、片段、参考和本次建议，候选可回原生成卡核对。
- [x] 等待期间手写正文或改变绑定，返回后不覆盖新内容，不自动换用未授权参考。
- [x] 能力不足时说明原因，成功时可核对完整候选和依据，两种情况均不提前制作。

## Comments

从 eddaa62c5 核对 15 的单项授权限制与 35 的原卡定位。按 E-06 走章节画布原生成卡的「提示词操作 → 智能编写」。该入口使用画布助手、Deep Agents、技能和预演工具，人工同意才保存，无后台制作任务。没有用方案摄影授权、试验流程或手动跳转替代。15 的成对产品证据仍待验，方案 storyboard 写作 Worker 不在本次画布证据内。

首败为正文已引用同画布文字卡仍禁用「开始编写」。允许核对已明确引用的文字后，等待「正文差异」5000 ms 超时，含引用的改稿只显示一段。补只读整份比对后 e1569c28b0a0587383da3762795f254c 通过。初次类型检查四处 TS2339，按 basis_ids 收窄目标。等待期间替换绑定后重开仍有一个同意按钮，原来源未变导致未拦截。对编写预演增加生成卡本身的版本内容校验，9269411c9537522384f3d87de91c7db4 重开无同意按钮。

a7971fc19 同步 657ffc565 后在 fe775db91 用 Chrome、隔离 MySQL 8.0.39、本地受控提供方与合成资料逐例复验。

- --writing-reference 画布 f4ca938fccfc5033ba309dd1bbd6d90f。雨停镜头备选 p2，draft 卡经 read_canvas、load_canvas_skill、preview_canvas_changes 共四次助手实收。核到 video-generation 技能正文、门闭、敲三次后转身、背向门、等待上镜画面、敲门声、手写雨夜、采用雨夜和目标模型。原版动作、章节原文和未选卡正文未发。整份差异保留文字引用，同意后原卡正文为「雨夜的街道」，foley 仍指 noise，撤销、重做、重开和另一主体 390 宽重读通过。
- --rebind 画布 422ba9eb676d52b9a314d89bdde7432b。预演后暂挂回复，用公开保存将同一绑定换至新卡，实收不含新卡雷鸣。--late 画布 c89cd2365b4b501ead7092e96738b8d3。等待时改为「等待时手写街道」。两例重开原候选均为 superseded，按最新修订直接同意返回 409，新稿和绑定保留。
- 受限样本最初用正文未引用的文字绑定，提示等待 15000 ms 超时。公开重读确认该绑定保存后为空，故不据此判断。--bound-frame 改用公开上传合成 PNG，画布 f60799898b675c57911a9f022163f610 重读确认首帧仍绑定，提示核对参与者身份与素材引用，开始编写禁用，助手零请求，修订仍为 1。四例运行控制 calls、check_calls、media_calls 均空。已清理独立容器、卷及浏览器缓存。Vite 仍报告既有 CSS 嵌套、动态导入和 Node 弃用警告。

复验用无业务 .env 工作树、Node 24 和项目同版解释器。每例单独建立 jellyfish_check_s05b_t29s11i38_ 前缀空库。设置 CANVAS_BROWSER_DATABASE_URL 指向独立回环 mysql+aiomysql 库，CANVAS_TEST_PYTHON 指向该解释器，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，JELLYFISH_BROWSER_OUTPUT 指向每轮独立临时目录。运行 node front/tests/shotPrompt.browser.mjs，每次单加 --writing-reference、--rebind、--late 或 --bound-frame。pnpm --dir front run typecheck、git diff --check、backend 下 python -m pylint app 通过（10.00/10）。S01b 可按上述画布、会话轮次、技能、工具预演与审批回执核对。未独立复核 Trace，业务结论来自受控实收、公开重读和审批响应。未变更任务入口、公共模型、迁移或 OpenAPI。未覆盖所有配色、媒体参考编写或真实模型质量。
