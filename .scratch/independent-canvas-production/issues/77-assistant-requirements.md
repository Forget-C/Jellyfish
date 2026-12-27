# 77: 助手整理验收要求

**What to build:** 只处理指定范围，候选经确认采用，后续设计变化不扩大检查。（S10a 用户故事 132、133）

**Blocked by:** 76

**Status:** ready-for-agent

**验收边界**　从真实浏览器走公开入口、隔离 MySQL、实际业务 Agent、适用的 Skill、工具及本地受控提供方。后台用实际 Worker，对照授权、实收、业务回执及重开结果。

**规格对照**　J-01

- [ ] 明确选择需整理的要求、设计或片段，先说明范围，再由助手提出可编辑候选，不能擅自增加检查材料。
- [ ] 分别执行取消、修改后采用和只采用所选要求。只有确认的内容进入验收卡，已有无关要求保持。
- [ ] 核对受控实收只含授权依据，设计变化及迟到候选不覆盖后写内容。重开仍能独立维护，不自动送验。

## S10a 独立验收卡复验

复用 76 的验收卡与关联入口，在自由画布单独验证 77。公开边界为浏览器选卡、对话、反馈与审批，受控提供方请求体，以及公开会话、画布、运行与报告接口。只覆盖用户明确选中验收卡和指定其关联文字，无法证明任意片段授权、真实语义、费用或完整委派。

- 首次冷启动导航超时。保持原超时，重新启动并复验。点击验收卡会打开模态，关掉详情再打开助手并等待模型就绪。原同卡审批仅能全选，等待「采用构图」复选框失败。现仅对每组一条独立要求的同卡建议逐条勾选，整组混合修改不拆分。无勾选禁用同意。直接只采用动作、保留原光线要求的首轮通过。
- 增加修订后发现两处差异。原审批调度为每组单独修订，受控回复一次返回两组无法匹配。且修订时 read_canvas 实收由 brief、check 扩大到 outside。改为仅修订勾选的组，未选组明确拒绝，现有验收卡修订限定到该卡与既有关联。沿用分组决定和版本冲突回执，无公共契约或迁移变化。
- 合成画布 94dcf6d24ef84dbc9299ff7ea4ac74ea。拒绝后修订号不变。再提议后只勾选动作，通过「输入其他意见」将右手握伞改为右手始终握伞，再同意。受控端逐次核对消息无「无关背景配色」，读取只含 brief、check。重提后以公开保存接口修改来源并人工写入同标识构图，旧审批按原修订提交，回执对应组冲突。重开后仅一条原连线，保留光线、指定雨夜的修订动作和人工构图，正文可编辑。运行和报告均为空。
- 重放使用 Node 24、Chrome、ffmpeg、独立空 MySQL 8.0.39 临时库。清空环境仅传 HOME、PATH、CANVAS_BROWSER_PYTHON、PLAYWRIGHT_CHANNEL=chrome、CANVAS_ASSISTANT_TEST_API_PORT=18778、CANVAS_ASSISTANT_TEST_WEB_PORT=14778、CANVAS_ASSISTANT_PREPARE_ONLY=1、CANVAS_ASSISTANT_MYSQL_URL=mysql+aiomysql://用户:测试口令@127.0.0.1:临时端口/jellyfish_check_s10a77browser_随机后缀 与独立 JELLYFISH_BROWSER_OUTPUT。运行 node front/tests/canvasAssistant.browser.mjs，复用脚本内临时文件存储和本地受控提供方。pnpm --dir front run typecheck 通过。
- 保留原勾选状态。实际助手及 read_canvas、preview_canvas_changes 已走通。本轮没有提交后台生成或送验，未验证 Worker、单独 Skill、窄屏与多主题、任意设计局部读取、关联变化后的重新授权、跨项目或自动审批。修改候选通过反馈再审批，未提供逐字直接编辑框。
- backend 下 python -m pytest -q tests/test_canvas_assistant_edit_api.py -k 'not mysql' 使用临时 SQLite，38 通过，2 未选。MySQL 证据来自上述真实浏览器专项。
