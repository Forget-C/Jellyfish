# 11: 跨范围借用资料

**What to build:** 明确引用试拍、他章、其他方案或历史对话，只取获准材料，不迁移会话和写权。（S11 用户故事 8、18、19、101）

**Blocked by:** 04, 05

**Status:** ready-for-agent

**规格对照**　A-06、B-06

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 分别对 A 的一份成果、同章另案、他章和历史会话做未引用与明确获准引用对照，按实收核对范围。
- [ ] 借用不迁移会话、历史或选片，不取得源作品写权。源目标退出时只保留可合法查阅的内容。
- [x] 读取后撤回许可或让原链接过期，再问时不靠旧摘要、同名副本重新外发，说明可继续的部分。

## Comments

从 `907f035e7` 复用方案助手、`PlanAgentAccess.verify`、Deep Agents 和 `load_canvas_skill`。最初单测拒绝新字段，补上位置契约后，浏览器向方案助手明确提交试拍文字卡，但受控端只收到目标场次与旧问答。按来源复核并加载单份资料后，借用轮不再携带旧对话，也不进入方案与配对画布的后续外发。只允许同项目的一张试拍文字卡、一场方案已采用剧本或本人一轮已完成的普通方案问答，不能用嵌套引用带回受限答复。

复建在回环地址单独启动 `mysql:8.0.39`，新建空库 `jellyfish_check_s05b_t29s11i11_<唯一后缀>`。检查 39611、39711 空闲，设置 `CANVAS_BROWSER_DATABASE_URL` 指向该库，`CANVAS_BROWSER_MYSQL_STARTUP_MS=90000`，`CANVAS_TEST_PYTHON` 指向后端解释器，`JELLYFISH_BROWSER_OUTPUT` 指向新临时目录。根目录运行 `node front/tests/sceneCharacter.mysql.mjs --borrow-discussion`。合成两章、同名方案和直接创建的试拍画布，真实浏览器调用公开接口，实际 Worker 处理章节分析，方案讨论同步执行，本地提供方按次核对消息和 `shot-staging` 工具结果。

合入 `8529b1feb` 后在 `ed8147776` 加上样本编辑窗口主动释放再验。摄影区先不引用，再逐份选择试拍雨声、同章另案第二场、他章第二场和问答蓝伞。每次两条实收，未选文字、无关场次及先前问答没有混入。独立窗口重读试拍文档、两份来源方案、来源问答与目标方案，均与原样本一致。首次模型请求后撤回制作项目许可，仅收到一次请求，后续外发被拒，整轮返回 403。原号及新号重试均为 403，历史重读不显示该轮。恢复后同卡替换文字，旧修订 409，继续讨论本场未收到旧文、替代文字或受限摘要。经公开入口退出合成试拍和同章来源方案，独立历史和重开助手仅保留他章的借用回复，无新推理。未构造已有正式选片的来源，第二项保留未勾。未验图片或视频内容、独立多账号、逐份场次撤权或真实提供方质量。复用公共观测，Phoenix 待独立核对。

在 38111 只加载本工作树服务和内存库生成 OpenAPI，执行 `pnpm --dir front run openapi:gen`，核对仅涉及 PlanDiscussion 及三个借用类型。`pnpm --dir front run typecheck`、`git diff --check` 通过。环境没有 uv 命令，使用后端虚拟环境解释器执行 `python -m pylint app` 和合入后的方案助手服务与 schema 局部检查，均为 10.00/10。合入后 `python -m pytest -q tests/test_plan_borrow.py tests/directing/test_plan_replay.py tests/test_canvas_assistant_skills_api.py` 通过 7 项。沿用既有 Vite 样式嵌套和动态导入告警。自建容器已停止移除，临时服务端口已释放。

补充回归：在本票分支合入技能资格变更前启动的 `python -m pytest -q tests/test_plan_borrow.py tests/test_canvas_assistant_api.py tests/test_canvas_assistant_skills_api.py` 已完成，113 项通过。合入后的验证以以上浏览器和 7 项专项回归为准。
