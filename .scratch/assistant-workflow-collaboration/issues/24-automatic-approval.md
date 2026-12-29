# 24: 画布自动审批边界

**What to build:** 只允许指定画布的普通编辑，方案、已有提示词、撤镜、制作和验收不继承权限。（S11 用户故事 49、101、102）

**Blocked by:** 05, 21

**Status:** ready-for-agent

**规格对照**　D-05

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和实际助手路径办理。对照用户原话、所见版本、预演、决定、回执及另一获准会话的重读。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 默认关闭。只在指定画布开启后，对普通建卡、明确连接和布局按原话、分组差异与独立复核结果决定。
- [ ] 切换同名画布或回配对方案，设置不扩散。独立复核失败、材料不全、超限或失权均不自动同意。
- [ ] 分别尝试方案写入、已有提示词采用、重要冲突、撤镜、删除、制作及验收，均保留原业务要求的决定，记录发起者、决定者和执行者。

## Comments

以 `6dc1c95e2` 的 05 配对与 21 分组验收为前置，实施 `9fb1b376a`，合入 `c8fd20089` 后复验点 `4d13a8181`。沿用 D-05 的公开助手对话、实际工具预演、独立复核、决定、执行和第二浏览器上下文重读。局部 API 回归与产品证据分列，三条均未全签。

- 首败是明确删除仍标为可自动批准。收紧后，局改已有提示词仍获批而指定文本卡正文无法送审。普通建卡、候选连接和布局初次也均未进入复核。修复后又发现“一张文本卡”可被两个独立组各建一次，现按整份预演核对数量。执行角色原先缺失，两个公开重读用例均报 `KeyError: executor`，现仅在执行后记录。
- 开关仍按画布保存，默认关闭。原话明确、可逐组核对的单张文本卡创建、所选文本卡正文、两端明确的候选连线、选区定量平移可以送审。平移可同时指定新分组名，浏览器仍须领取和实际执行。新增布局动作 `automatic` 和审批记录可选字段 `executor`，已从本树 FastAPI TestClient 提取 OpenAPI，经生成器同步前端。未改任务字段、公共 Worker、模型表或迁移。
- Chrome、MySQL 8.0.39、Node 24.22.1、本机受控文本提供方和实际助手原生工具。初次浏览器运行时生成目录整理引发 Vite 热更新，等待消息框超时。稳定后自由和项目画布分别将快速推近改成缓慢推近，第二会话读到实际正文、决定与编辑执行角色，轮次 `00277288-90f6-4ab4-8061-27f7f7981ca7`、`76dc113d-5ad7-4d56-bb4f-662e3b125f53`。随后选中同卡右移 70 像素，两次实测坐标均增加 70，重读布局回执为 applied，执行角色为 canvas-editor，轮次 `82de643e-24ac-4fc9-a930-ffbd8aab770d`、`45ba751c-d74d-40d8-9e87-4d6d288a7107`。
- 隔离库曾对照轮次 `a55856eb-b20d-46f5-a442-40ef94440323` 与 `0dc331ab-0da6-4254-a81f-a972ebe777f2`，发起者 admin，自动决定为 canvas-operator，编辑组与 layout 分属不同申请。手动接续轮次 `c81ca275-0fd6-490a-85b4-25a6f25cd1d3` 和 `22cf6075-8192-4390-87f2-1ca50a9c7d10` 的决定主体均为 admin、human。S01b 可按轮次对照独立复核和签发，布局实际执行以编辑器回执为准，业务判断不读 Trace。
- 公开 API 回归覆盖同名画布不继承、普通建卡与明确连接、分组超量、预览、局改及整段提示词、删除、解除引用、手改冲突、超限、失权和关闭再开。初次本机回环受限且生成数量测试暴露缺失导入，修正后相关回归 63 通过，另有 2 项依赖隔离 MySQL。新增数量回归连同建卡和连线 3 通过，同名 1 通过，独立观测与布局复验 9 通过，执行角色和审批复验 15 通过，范围有重叠。未安装 uv，使用独立依赖副本执行 `python -m pylint app` 10.00/10，前端 typecheck 和差异检查通过。
- 仍缺同名切换、返回配对方案、普通建卡及连接、失权与超限的完整浏览器对照。方案写入、提示词采用、重要冲突、撤镜、删除、制作和验收未全部逐项在浏览器核对三方主体。这里仅核实编辑执行服务与布局编辑器的角色，未将角色当作具体浏览器本人身份证明。未对其他流程推断签收。

复验按 03 票建立独立回环 MySQL 空库（每次新建 `jellyfish_check_` 前缀库）、预建表、私有存储和输出目录，设置 `CANVAS_ASSISTANT_MYSQL_URL`、`CANVAS_BROWSER_PYTHON` 和指向独立树 backend 的 `PYTHONPATH`，不加载业务配置。前端依赖使用隔离副本和只读包链接。初次原样复制相对链接失效，改为指向同版只读包。Vite 仍报告已有 CSS 嵌套和动态导入警告。

```sh
PLAYWRIGHT_CHANNEL=chrome CANVAS_ASSISTANT_SINGLE_ONLY=automatic CANVAS_ASSISTANT_TEST_API_PORT=18924 CANVAS_ASSISTANT_TEST_WEB_PORT=14924 JELLYFISH_BROWSER_OUTPUT="$(mktemp -d)" node front/tests/canvasAssistant.browser.mjs
# 另建空库并增加 CANVAS_ASSISTANT_REVIEW_FAILURE=1 重跑上行
pnpm --dir front run typecheck
(cd backend && python -m pytest -q tests/test_canvas_assistant_layout_api.py tests/test_canvas_assistant_edit_api.py tests/test_canvas_assistant_generation_api.py tests/test_automatic_approval.py tests/test_agent_tool_access.py tests/test_canvas_assistant_structure_api.py -k 'automatic or auto_approval or independent_review or named_match or edit_only or approval or layout or one_card_request')
(cd backend && python -m pytest -q tests/assistant_tracing.py)
git diff --check
```

合入后复验转人工时，原页面等待 8 秒超时，后台随后返回 200。测试改为等待 30 秒，涵盖独立复核 20 秒上限，未改服务超时。自由画布受控提供方返回重复决定字段，项目画布明确要求人工，两者均保留原稿、记录待人工原因，手动同意后才由编辑执行服务写入。第二上下文重读轮次 `829e9264-a8fa-43e0-a8d7-327ed7b8d8db`、`1d88514e-f4de-4f44-87b6-3d9a1241b8ab` 均依次为 automatic/manual_required 和 manual/applied。

两项 MySQL 回归直接对空库运行首先报 providers 表不存在。每项改用独立预建表空库，设置 `JELLYFISH_TEST_MYSQL_URL`，从 backend 分别执行下列命令。重启项实际启动 HTTP 服务和 Worker，通过。冲突重放项另库复验通过。

```sh
python -m pytest -q tests/test_canvas_assistant_edit_api.py -k 'requires_approval and mysql and restart'
python -m pytest -q tests/test_canvas_assistant_edit_api.py -k 'requires_approval and mysql and conflict'
```

[双线审查复验](../review-fixes.md#剩余票双线审查复验)　签发后投影中断可查回原决定。保留敏感操作禁用自动签发的回归。

[二次审查复验](../review-fixes.md#二次审查复验)　按同版布局申请和组在登记外发前持锁复查，迟到的失败不得覆盖已签决定。
