# 45: 集中受理重放与调度

**What to build:** 断线按原请求逐卡查回，区分未受理、未知与排队，按资源限制释放占用。（S10a 用户故事 72、73、75、77）

**Blocked by:** 43

**Status:** ready-for-agent

**验收边界**　经同一公开业务路径配隔离 MySQL、文件存储、实际 Worker 和本地受控提供方制造交错。对照原请求、逐次实收、公开回执及独立重读，分别计生成、查询、取消和下载。

**规格对照**　E-08、F-01

- [ ] 同一次确认包含多张卡，分别在部分受理和全部受理后断开客户端，从原请求逐卡查回运行、未受理及未知状态。
- [ ] 重复同一提交不得整批重发，已受理项继续。只有确认未受理并重新满足条件的项可再次提交。
- [ ] 让两卡共用参考，其他卡超出资源或供应商并发限制。无实际前置的卡可并行或独立排队，终态按卡释放。
- [ ] 重开只恢复实际任务与待核实请求，临时勾选不恢复，逐卡对照实收无漏计或重复生成。

## Comments

- 43 已合入起点 38f2d216c。复用原公开 HTTP、浏览器、隔离 MySQL、临时文件、实际 Worker 与受控媒体边界。只看回执会漏掉重复外发，只看提供方会漏掉拒绝、未送达、排队与重开丢失。保留原验收框。
- 首败为输入变化后 /run-receipt 返回 200 空结果。9de4bfb72 在现有运行回执表保留明确业务拒绝。相同身份与预检凭据查询返回既有 CanvasError 409，例如 PREVIEW_STALE 的 target.rejected_card 为 changed。空回执与身份冲突仍待核实。无需迁移，未变更路径、状态码集合或 OpenAPI schema。恢复原输入后重放仍为原拒绝，重新预检并给新请求才受理。
- 浏览器首败为第一项查询断线后第二项未显示已受理。修复后第二项独立恢复，第一项仍待核实，再次核实成功。第二轮测试仅连线未显式绑定，实收无 images，补上首帧绑定。第三轮合成画布 2ce90a60b29e5e0599e9d066a23299f2 通过。按 43 的隔离步骤重放，将库名前缀改为 jellyfish_check_s10a45_，执行 node front/tests/productionDrawer.browser.mjs。容器退出时停止并移除，浏览器夹具使用 WorkerLimits(submit=1)。
- 全部受理及部分受理均在真实服务处理后丢弃响应，重开后查原请求。前者经生成控制，后者经浏览器公开 HTTP。前者重开无勾选，重放未新增运行。后者两张共享同一 PNG 首帧，一张改变正文未受理。持有提供方响应时一张运行、一张排队，释放后均完成，重复原请求只返回先前结果。含既有单卡在内共五次生成，两次图像、三次视频，视频查询和下载各三次，未发起取消。前一范围还逐个下载核对三张图与一个八秒视频。
- 未模拟形成第一条回执后进程突然终止、撤权导致无权查回、真实供应商配额或远端计费。明确拒绝只在预检凭据可核对时记入，权限检查前丢包等无回执情形持续待核实。未另验跨设备恢复及部分拒绝的抽屉显示。
- backend 下执行 pytest -q tests/test_generation_canvas_runs.py tests/test_canvas_assistant_generation_api.py tests/test_approved_canvas_generation.py tests/test_canvas_mcp_generation_runs.py，72 通过、11 跳过。前端 pnpm run typecheck、pnpm exec eslint src/pages/aiStudio/generationCanvas/useGenerationCanvasRuntime.ts 通过。以上验证在合入独立成果浏览改动 ed33a1c43 前完成。
