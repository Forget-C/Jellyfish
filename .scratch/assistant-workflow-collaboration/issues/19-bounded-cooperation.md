# 19: 流程与专业双向协作

**What to build:** 在实际产品入口验证流程调用受限专业、助手查回及越权转派和绕回祖先被阻止。（S11 用户故事 31、35、38、118、119）

**Blocked by:** 16, 18

**Status:** ready-for-agent

**规格对照**　C-05、K-06

**验收边界**　真实浏览器经公开入口、隔离 MySQL、存储、实际 Deep Agents、Skill 和工具核实，后台走实际 Worker。区分能力可见、正式受理与生效，未接入的能力保留缺口。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 用同一专业对照助手发起标准流程、流程使用受限专业、助手查回业务结果，分开记录 S02f.4 E6 和 S11 产品入口证据。
- [x] 核对临时委派默认一层，专业不得继续自主转派、越权写入、代批或自行制作，独立审批不能调用操作工具。
- [ ] 通过别名、改参、切会话、重启和接管尝试回到祖先目标，产生影响前拦截，无重复受理、外发及额度刷新。未接通路径单列。

## Comments

从 6807ead5c 复核 16 和 18。18 的单场摄影受理与标准界面查回只覆盖单项任务。19.1、19.3 受 ADR 0125 暂停的 S02f.4 E6 限制，未取得相同专业从正式流程调用、助手查回、可信祖先目标判定的产品证据。画布内改名重复委派和刷新后预算一致不能证明别名、改参、跨会话、重启或接管保护。恢复后须沿 K-06 以同一业务目标对照任务、外发和预算。

沿用 16 的隔离步骤。Node 24.22.1、Chrome、回环 mysql:8.0.39 端口 33519，每次预建单独 jellyfish_check_s11_i19_ 空库表，独立临时存储和本机受控提供方。两个入口分别运行：

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_ATTACHMENT_ONLY=specialists node front/tests/canvasAssistantMedia.browser.mjs
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_SINGLE_ONLY=automatic CANVAS_ASSISTANT_TEST_API_PORT=18919 CANVAS_ASSISTANT_TEST_WEB_PORT=14919 node front/tests/canvasAssistant.browser.mjs
```

19.2 独立审批通过。两张画布 ed7eb2b6、1eedc098 各复核正文和布局，独立复核实收无工具，核对审批差异、回执和写入。专业新增第三轮断言后，旧受控脚本止于第 12 次实收，等待第三轮结论超时。补齐受控答复后首轮与尚未退出的旧进程撞 17681，待 17681、18681 空闲后另换空库。

19.2 仅签画布临时委派与独立审批。库尾 1798537982，审看依赖与重开、补充素材后重复委派均通过。第三轮 bf7d1e22 主助手一次委派，三次分镜专业均无工具，受控端分别主动回传二次委派、建卡预演和批准决定。三份回执均 failed，主助手汇总一次，共 16 次实收，无下层请求或提案。重读画布正文、版本未动。MySQL 三轮，tasks、generation_canvas_runs、canvas_assistant_generations 和 canvas_assistant_previews 均零。本项验证无制作能力和实际制作，未提交正式任务，未启动 Worker。

浏览器两入口、node --check front/tests/canvasAssistantSpecialists.mjs、pnpm --dir front run typecheck 和 git diff --check 通过。既有 Vite CSS、动态导入与 Node 弃用提示保留。S01b 沿用委派、专项及独立复核调用，未以 Trace 判定。S02g 无任务读写入口变更，无公共模型、迁移或 OpenAPI 变化。
