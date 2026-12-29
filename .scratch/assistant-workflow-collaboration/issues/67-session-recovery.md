# 67: 断流、压缩和重置

**What to build:** 保留已收内容及可查正式成果，重开不重发，旧答复不能跨代生效。（S11 用户故事 96、100、107）

**Blocked by:** 57

**Status:** ready-for-agent

**规格对照**　I-06

**验收边界**　在真实浏览器和公开任务入口按原请求查回，隔离 MySQL、存储与实际 Worker 核对先后。分别记录停止、取消、已发、仍未知及新增实收。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 在含部分回复的轮次中断流再打开，已收内容保留且不重复展示，按原受理查回，无额外发送。
- [ ] 压缩后可定位有效决定、来源和未决事项。重置后旧答复和旧操作不能在新一代会话中生效。
- [ ] 再从原业务查询已受理任务、正式成果和合法回执，按当前资格展示。失效附件和旧摘要不能重新授权。

## Comments

从 d8560e61e 核对 57 的活动轮互斥、原问题及后台分离，沿用 64 已开放的三版授权。7d0579794 扩展浏览器用例，9ca2cf1e8 合入 62、71。S01b、S02g 沿用快照、事件、原运行和 GET /api/v1/film/tasks/{id}/result，只增加测试读写，无新增生产入口、任务字段、迁移、公共模型或 OpenAPI 变化，业务不读 Trace。

沿用 64 的无业务配置环境，Node 24.22.1、Chrome、专用回环 MySQL 8.0.39 端口 33667。每轮新建 jellyfish_check_s10b74_s11i67_ 加时间和进程号的空库，独立 TMPDIR、输出、私有存储，合成文字和本机受控提供方。API 和网页使用 18467/19467，合入后断流另用 18567/19567。设置 CANVAS_ASSISTANT_MYSQL_URL、CANVAS_BROWSER_PYTHON、本树 backend 的 PYTHONPATH、JELLYFISH_BROWSER_OUTPUT 和 PLAYWRIGHT_CHANNEL=chrome。

```sh
CANVAS_ASSISTANT_REFRESH_ONLY=1 node front/tests/canvasAssistant.browser.mjs
CANVAS_ASSISTANT_RECOVER_HISTORY=1 node front/tests/canvasAssistant.browser.mjs
pnpm --dir front run typecheck
git diff --check codex-s11-remaining
```

首次断流库尾 4698_2762，829db8e0 长回复两次实收，截断、拒绝、连接中断和工具参数中断各一次，MySQL 四次 turn.interrupted，任务零。补读事件表首次误用 turn_id/type，按 source_id/kind 复核。扩展用例首败在提供方仅接受旧压缩示例。补输入核对与受控追问后，问题同时命中日志和问题卡，改为定位标题。随后重置恢复默认模型，新轮已完成但等旧模型回复超时，改查新轮、实收及旧摘要是否出现。保留既有 Vite CSS、动态导入和 Node 弃用告警。

合入后断流库尾 4921_11235 通过。37b3f718 两次实收，刷新期间有重复事件和漏事件，正文、工具、复制全文及尾部事件一致。49d4f224、8be13784、916409d5、f790ccf9 各保留首段与中断提示，严格定位只见一份，原号和游标可查，未完成工具未执行，实收各一次。MySQL 一轮完成、四轮中断，无任务。不以此证明中断计费或释放，见 71。

合入后库尾 4912_10871 已查回两份任务，但测试端将恢复默认模型后的新讨论算入无工具流式制作，期望 2 实得 3。重开后先核对零新增，再用公开接口显式选回原工具模型，保证同一模型核对新轮上下文。

首次选回模型漏带新代次，409 CHAT_CONVERSATION_CHANGED。读取新快照并传该代次后，库尾 5023_14193 通过。608ca946 第一版完成、第二版在途时停止，未取消。放行后实际 Worker 完成第二版，重启再查仍只两版。压缩后原轮第一版可定位，工具模型收到第一版来源、固定机位决定和雨势待定摘要。待答 7b19c992 时重置，旧答复和旧生成操作均 409。重开实收仍 10，显式新讨论后 11，旧问题和摘要未带回。MySQL 代次 1、摘要空、仅新轮 195a5552，两份审批 33efb880、c13d28ae 仍 admitted。按运行 440c19ee、2e8c05e6 及原任务 6200c7bc、2fe4e7c8 查回「左手持伞」、助手来源和 succeeded。制作实收两次，无第三版，无结果未知，实际费用未知。

67.1、67.2 在上述自由画布路径通过。67.3 原主体查回通过，保留部分。复用 40 的重置后附件零实收及 test_revoked_reference_cannot_return_through_summary_or_same_name 的独立 API 证据，未将其代签为同一 MySQL 浏览器旅程中的附件撤权、换主体及审批可见性复验。未外推至其他正式成果。类型及差异检查通过。
