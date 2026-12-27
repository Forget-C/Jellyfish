# 46: 素材标识与显示代号

**What to build:** 按真实来源、用途和顺序保存，候选重排不换绑，同名同号不补失效来源。（S09a 用户故事 94、96、99、107）

**Blocked by:** 39

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-01、F-05

- [ ] 为同名、不同成员或同图不同用途保存实际来源、所指位置、具体成员、用途和输入顺序，可从显示代号追到真实对象。
- [ ] 重排候选、改名及刷新显示编号后，已选来源与使用顺序不被新编号替换，明确改序只调整所选用途。
- [ ] 撤回或令来源失效，再加入同名同号内容，旧指向仍需核对，不按显示值补绑，也不借提示词扩大人选。
- [ ] 分别说明本次临时代号、接收端本地显示与供应商代号的适用范围，交付前保存业务指向，不预建画布或认定实收。

## Comments

### S09a 人物图片顺序与图号，部分验证

39 已在 9771423d9。契约 84b6f4672 仅 PlayerImage 新增可省略的正整数 input_order，例 {"file_id":"F","object_id":"script:lin","source":"shot","purpose":"主体","input_order":2}。旧引用可省略，无迁移。业务 95dcf5f8e。

- 46.1 公开 PUT、独立 GET 核实两个林渡同一原件分别作为主体和体态参考，按镜头、participant_id、object_id、file_id、source、purpose 核对。图号取参与者展示位置，不落库。具体演员套别、组合成员及制作位置多用途留联验。
- 46.2 首败 input_order 返回 422，加入字段后默认图已换导致纯改序又报 422。改序不重选来源，反转参与者、改成同名、刷新图号仍保留各自输入顺序和原件。重复顺序首败 200，修后与零、负数、小数及布尔值均 422，原配置不变。浏览器覆盖单图填序、显示原件编号及重开，未操作图片库候选排序。
- 46.3 撤为 review，已有同名替代文件，提交缺失原件 409，提交 display_code 422。原待核对与另一用途仍在，声音中提及工程师不新增人选。存量图后来不可读、Agent 过期代号解析与实际编写未验。
- 46.4 本镜图号仅显示，编写代号仅限当次，接收卡本地显示与供应商提交分别转换。只读对照 S10a 1e905d740 的 PromptReference.binding_id 和画布 input_order，方案无接收卡，不预建绑定，不认定实收。

无 .env 票树，Python 3.12.7，backend 下 uv sync --offline --frozen。根目录 pnpm 10.34.10 执行 pnpm --dir front install --offline --frozen-lockfile。用 tests.simplification_baseline.workload(回复实例, provider_handler=observe) 的隔离 client.get('/openapi.json', timeout=80)，回复实例用 tests.agent_validation.test_shooting_factory.Replies()，observe 同模块。成功响应写完 front/openapi.json 再 pnpm --dir front run openapi:gen，消除无关空行，schema 只变 PlayerImage。

backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 最终 1 过，SQLite、隔离 PNG、真实 Worker、本地提供方仅准备阶段 1 次文本请求。Node 24.22.1 下 pnpm --dir front run typecheck 通过。浏览器首次遇生成目录热重载和 Vite 取消构建，停本票残留服务。根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --images 重跑通过，章 b5368ad0、方案 13295d11、镜 04112492 修订 2，桌面与 375px 重读通过，未见任务、画布或媒体增量。非阶段视频正向对照，未测真实语义费用。回环端口已释放。

自动审批拒绝反向应用本地差异和同步集成分支的组合操作。保留独立票树，集成 4d2aa0f7b 非本票祖先。合并代理需保留 40 的 span_id 键与本票 _image_binding 比较，片段顺序唯一及显示图号需联验，重取契约并复跑受影响检查。

backend 下 uv run pylint app 为 10.00/10。两次浏览器临时目录均已清理。

### 集成复验 40、46

在 ce9c4f884 合入 f2608bc6c，前后均按镜、参与者、片段比较去掉 input_order 的图片绑定。新增片段间重复顺序断言首败，整镜与片段共用唯一性检查后，backend 以票树 Python 执行 -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 1 过，含整镜与片段冲突 422、独立顺序重读。两个变动生产模块 pylint 10。隔离 API 重取 OpenAPI 仅 PlayerImage 变化，临时生成客户端 diff -qr -B 一致。front 下 pnpm run typecheck 与 ShotStagingFields.tsx ESLint 过。根目录 Node 24 CANVAS_TEST_PYTHON 指票树 Python，node front/tests/planShot.browser.mjs --spans 含 images 路径通过，章 61155851、方案 c7f85440、镜 c5b8b810 修订 2，图1.1 顺序 1、整镜顺序 2，桌面及窄屏重开，无额外请求。既有 Vite 警告，未扩展其他联验范围。
