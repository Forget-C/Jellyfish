# 40: 从讨论材料到明确绑定

**What to build:** 仅把明确选中的附件落实到指定卡和用途，移除或失效后不复用旧授权。（S11 用户故事 19、61、62、107）

**Blocked by:** 04, 07

**Status:** ready-for-agent

**规格对照**　F-01、F-02

**验收边界**　真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker。核对同次运行的预期、实际材料、收件及业务重读，助手推理、制作与验收分别计数。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 先只比较附件，确认生成卡输入未变。随后明确指定其中一份、目标卡和用途，经核对后仅对应位置新增绑定。
- [x] 同名素材、比较中的另一张图及临时选区不随之采用，重开核对来源、文件身份和顺序。
- [ ] 移除、取消、重置或失权后，不凭旧摘要再次绑定和外发，保留已合法完成操作的事实。

## Comments

在 `0182c1b2e` 核对 04 双来源及 07 显式定位后，沿用 F-01、F-02 的真实 Chromium、公开 API、隔离 MySQL 8.0.39、私有临时文件及回环受控提供方。先单测重置待发附件，再将原用例直接保存绑定改为仅保存候选，浏览器进入指定视频卡，点「采用 @图片2 为首帧」。这两次对现有产品行为的检查首跑均通过，无生产改动。Vite 保留既有 CSS 嵌套和第三方动态导入告警。

- 自由画布 `d96090e88da94da9a05d48dc1a27e3eb` 仅采用红图 `b6c13b3e58284572aa9a555c73ff4a5d`，同名蓝图 `27e10b04e91046f699cb73f37b301150` 未采用。
- 分镜画布 `6dec01935b8942f096bf21c216400fd7` 仅采用红图 `0bf8ea41c69e444a9e72b8297be3c131`，同名蓝图 `82090408e6ce4b188836583eb47123b7` 未采用。
- 两边每次重读均为候选顺序 other、reference，只有 consumer 首帧绑定 reference 的 image 第 0 位。比较中的本地蓝图、另一张同名上传和先点击的另一个视频卡没有被采用或改动。每边助手推理 4 次，依次收到蓝红两图、取消后零图、撤蓝后仅红、重置后零图。重置清空待发附件，保留已采用首帧。制作、验收各 0 次，没有异步任务。
- 既有撤权测试单独通过，原件失权后同名图、旧摘要与旧图片均未外发。该项使用独立 API 测试库，尚未在同一 MySQL 浏览器旅程中核对失权后重绑及实际 Worker 收件，第三项保留。未验证助手自动代为采用。S01b 可按画布、文件、会话游标 10/16/25/32、保存版本和输入绑定核对，业务未读 Trace。未新增任务入口、公共模型、迁移或接口。

复验在无业务配置的隔离树设置 CANVAS_BROWSER_PYTHON、CANVAS_ASSISTANT_MYSQL_URL（一次性回环空库）、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000 及独立 JELLYFISH_BROWSER_OUTPUT。此次仅在运行副本把 8464/4464 改为 48640/47640。

```sh
CANVAS_ASSISTANT_ATTACHMENT_ONLY=pointer-delivery node front/tests/canvasAssistantMedia.browser.mjs
cd backend
python -m pytest -q tests/test_canvas_assistant_media_api.py::test_revoked_reference_cannot_return_through_summary_or_same_name
```
