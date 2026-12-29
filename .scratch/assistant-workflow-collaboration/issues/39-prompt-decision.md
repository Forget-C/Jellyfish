# 39: 整份提示词采用

**What to build:** 两种编写遇已有正文均展示整份差异，拒绝、采用、撤销和重做不发媒体。（S11 用户故事 49、57、58、59）

**Blocked by:** 24, 37, 38

**Status:** ready-for-agent

**规格对照**　E-06、D-05

**验收边界**　从真实方案或画布经公开 API、隔离 MySQL 与存储核对，智能工作沿用实际 Agent、Skill 和工具，后台走实际 Worker。区分讨论、业务写入和制作请求。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 分别用规则及智能方式更新已有正文，完整展示新旧提示词、时序、代号与实际绑定，自动审批不能代替采用。
- [ ] 分别覆盖拒绝、保留、明确采用和等待中新写，重读只出现最后有效决定，不凭自然语言猜测手改位置。
- [ ] 在标准界面撤销、重做并重开，正文和引用对应，助手面板不遮挡全文，新增媒体请求为零。

## Comments

从 aabc21852 逐项核对 24 已有提示词不自动采用、37 的按位置规则编写和 38 的真实助手候选。3315f6af1 实施单卡整份差异，192292c36 同步至 072add7f1。沿用 E-06 和 D-05 的实际画布、公开 API、另一会话重读、受控提供方实收与运行回执。未扩到批量填入。

- 规则首败为已有正文全文等待 4000 ms 超时。改后无位置卡已明确提示指定唯一位置，旧文案断言超时，按该卡真实缺项修正。首次通过 fecd995d47055b16b64ffbba0a1e9c08。追加并发后 61316bbd5bbc56bb913ac4acc291e313、4cb54bb895725222bb12652a8120b376 通过。备选 p2 的 attempt 对照长稿、交接、起始、动作、结束、预计 4 秒与余量 1 秒。保留未改，采用后标准撤销、重做并重读，引用 foley 仍指 noise。late 比对期间另存新稿，旧候选触发「核对画布内容」，另一个主体只读到新稿。
- 智能首轮重开时「建议已拒绝」在折叠区导致等待超时，改验公开快照。补核引用时复现原差异只有 noise 和敲门声，漏 foley。修复后 9badb949ec765e0084defe334e091e74 开启自动审批仍须手动决定，拒绝后重开为 rejected，原稿、绑定和修订 1 未变。9bb77b261acd5c80bbd43aa9ff050f0c 明确同意、撤销重做、390 宽另一主体重开通过。等待中新写和换绑读回 superseded 及直接同意 409 复用 38 涉及的同版业务校验。
- 截图发现编辑器另有 @文本1，新增对照断言复现缺代号。只在静态文字单输出顺序明确时展示编号。规则候选整份替换文字，并按原先次序把明确的文字引用列在新稿末尾供采用前核对。含媒体绑定、未确认引用、未知指令等沿用人工核对，不将此样本外推到各类媒体和指令。未签全部主题与视口，工作台套件由集成统一核对。

复验用无业务 .env 的独立工作树、Node 24、Chrome、MySQL 8.0.39 回环实例和合成样本。每次设置独立 JELLYFISH_BROWSER_OUTPUT、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，CANVAS_BROWSER_DATABASE_URL 指向新建 jellyfish_check_s05b_t29s11i39_ 前缀空库。逐条运行：

```sh
node front/tests/promptBody.browser.mjs
node front/tests/shotPrompt.browser.mjs --writing-reference
node front/tests/shotPrompt.browser.mjs --reject-draft
pnpm --dir front run typecheck
git diff --check
```

S01b 可按画布、位置、卡 ID 和绑定重建上述样本。无任务入口、模型、迁移或 OpenAPI 变化。Vite 既有嵌套 CSS、动态导入及 Node 弃用警告仍在。

同步后补号复验通过。规则画布 2dcd45c911785e00806ebddc30688cb6 使用同一脚本临时增加截图与视口切换，1440×900 并排，390×844 上下对照，全文可滚动且决定区可见。助手实收为零。智能画布 c6dde10c06c65dfb9ebe02ee6fb23879 通过 --writing-reference，实际助手四次实收，两种差异均核到 @文本1、foley、noise、敲门声。两例 calls、check_calls、media_calls 均空，类型与差异检查通过。
