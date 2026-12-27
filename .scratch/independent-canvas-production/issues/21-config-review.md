# 21: 手改配置核对

**What to build:** 分卡整组核对、配套生效并整体撤销，保留决定不重复询问。（S10a 用户故事 38、149）

**Blocked by:** 20

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开编辑、保存及预检入口验证，使用隔离 MySQL、文件存储和已核实的模型能力。对照有效输入与诊断，确定性操作不调用模型。

**规格对照**　C-08、C-09

- [ ] 在一组卡中混合手改模型、缺少可靠基准及可直接应用的配置，按 S03 展示发起依据、最新状态和本次提案。
- [ ] 每卡相关配置整组保留或采用，独立项可先应用，必须配套的项一起生效。提交时重新检查权限、目标与引用。
- [ ] 保留手改不重置上次自动应用依据，同一决定不重复询问，新变化只核对未决差异。
- [ ] 一次撤销恢复整组配置及制作关系，重做不重复建卡、不动历史文件。已有提示词单独处理。

## Comments

20 已复验。复用已确认的浏览器编辑、撤销重做、公开保存、重开与预检边界，观察整组配置、制作归属、正文和调用记录。遗漏真实费用与语义、并发撤权时序、已有文件字节。最小契约增加 ShotProduction.kept_video 可选字符串，例为稳定序列化的 [依据,现值,提案]。旧画布可缺省，保留决定仅用于相同差异去重，不参与授权或执行。

首败在手改模型的卡片等待“本次提案”超时。契约提交 5695cb696 改动 backend/app/schemas/generation_canvas.py、front/openapi.json 和 front/src/services/generated/models/ShotProduction.ts。kept_video 为 1 到 8192 字符的可选值，各组按模型、秒数、画幅、分辨率、音轨、首帧卡与文件身份排列，不纳入正文或种子。无需迁移。合入 99430ab6c 后从本工作树 app.openapi() 重建接口，移除该属性与集成接口结构完全一致。

浏览器沿用 20 的运行步骤，临时库改用 jellyfish_check_s10a21_ 加随机后缀。首轮画布 39bb543a22b45ead8bbffa0584b6db30 通过。补上空字符串保存返回 422、等待其他待核对行出现后再验证相同决定消失，画布 91da3e57cce356e68a72c90eee2cd35b 通过。手改模型卡选择保留，缺少依据卡采用 8 秒。撤销后逐卡深比较与原文档相同，重做后保存重开，手改卡和自动应用依据未变，缺依据卡正文保留。改提案后手改卡再次核对并采用首帧，输入与原备选相同。原预检正文断言通过，受控文字、验收、媒体回执均为空。失效首帧保持禁用，更新共用当前编辑权、文档身份、制作中状态及保存版本检查。未另测核对时并发撤权、历史文件字节或重新分段导致的位置歧义，不能代签 C-09 全场景。

pnpm --dir front run typecheck、VideoPlanUpdate.tsx ESLint 通过。backend 使用隔离依赖 uv run --no-sync pytest -q tests/test_generation_canvas_shot_productions.py 18 通过 2 跳过，uv run --no-sync pylint app 10.00，缓存写入受限。工作台全套第一次预检缺 pytest，指定现有虚拟环境后预检通过，chapter-semantic 的默认 Python 缺 uvicorn 中断。PLAYWRIGHT_CHANNEL=chrome pnpm --dir front run test:browser workbench-ui 单例通过。未将单例计为全套通过，核对弹窗本身未单验全部主题及窄屏。

合并 99430ab6c 后复跑类型检查、Chrome 画布 99011feaaa29598d9ac4782a230e78ed 均通过，隔离 MySQL 临时容器已自动移除。
