# 63: 补全和工具发起前停止

**What to build:** 主回复后停止本轮，未发起动作停下，已生效决定和独立任务保留。（S11 用户故事 92、106）

**Blocked by:** 16, 62

**Status:** ready-for-agent

**规格对照**　I-02

**验收边界**　在真实浏览器和公开任务入口按原请求查回，隔离 MySQL、存储与实际 Worker 核对先后。分别记录停止、取消、已发、仍未知及新增实收。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 分别在主回复已到仍补全、准备调用工具和尚未发起委派时停止，核对停止前后真实发送顺序。
- [ ] 本轮尚未发起的动作不再执行。已经成立的决定、原业务结果及独立受理工作保留，已发出事实如实记录。
- [ ] 另开一轮后仅按新指令动作，补全不延伸为额外制作，适用的原消耗仍可追溯。

## Comments

从 52d7b2e97 核对 16 的专业工具与 62 的轮次停止、独立任务重读，快进 4114f79c9。仅扩充原补全浏览器用例。Chrome、Node 24.22.1、专属 MySQL 8.0.39 容器 jellyfish-s11-i63（127.0.0.1:33563），每次建立空库 jellyfish_check_s11_i63_ 加时间戳，独立输出与私有媒体目录，合成画布、本机受控提供方。清空环境后按 62 传 HOME、PATH、PLAYWRIGHT_CHANNEL=chrome、CANVAS_BROWSER_PYTHON、JELLYFISH_BROWSER_OUTPUT、CANVAS_ASSISTANT_MYSQL_URL。

```sh
CANVAS_ASSISTANT_VIDEO_COMPLETION=stop CANVAS_ASSISTANT_TEST_API_PORT=38863 CANVAS_ASSISTANT_TEST_WEB_PORT=39863 node front/tests/canvasAssistant.browser.mjs
pnpm --dir front run typecheck
git diff --check
```

保留首败。复制依赖后相对链接失效，改为只读复用已有依赖。原 main 等待点未准备工具调用，preview_canvas_changes 断言失败。改为受控端先构造已开放的预演或委派调用，收到停止回执才返回。af08be6d 刷新后无法再读取 202 响应体，改在导航前记录原号。e8cd7182 后新轮未读画布，助手追加未读上下文提示，改为按正常路径先只读再答色调。

库尾号 1798535077。63.1 自由画布预演 a64d02eb、委派 d411016d 均在读卡后、第二次实收未回时停止，两轮只留下 context。场次画布 136ad612 主答雨巷方案已在活动快照中，读卡、预演后补全实收为第 4 次，停止再放行。刷新三轮均按原号 stopped，事件游标 15、21、22 与停止回执一致，未新增工具、专业结果或可审批提案。补全轮保留主答，迟回文案未写入。63.3 两处新轮 1589f6b7、99f5f771 分别实收 2 次，只读画布并答冷蓝色调，原轮仍停止。独立重读画布未改，视频实收、MySQL tasks、canvas_assistant_generations 均为零。

63.2 部分。MySQL 原轮 execution_progress.calls 分别保留 1、1、3 次已成功模型结算，每轮另有一次已实收仍 reserved，最终消耗未知，不认作未发或免费。上述没有取消任务，独立任务继续执行沿用 62 的实际 Worker 证据，未在同一补全窗口叠加已生效决定和独立制作，未验在线迟报结清，保留原勾选。浏览器、类型与差异检查通过，保留 Vite CSS 嵌套、动态导入和 Node 弃用提示。S01b、S02g 沿用轮次、工具、调用记录与任务读取，无生产入口、任务字段、公共模型、迁移或 OpenAPI 变化，未读 Trace。
