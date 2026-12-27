# 44: 承接画面与待选来源

**What to build:** 区分第七秒使用终点与文件末帧，分别处理已指定来源和待人工选帧。（S09a 用户故事 85、86、97、98）

**Blocked by:** 34, 40

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-06

- [ ] 第一段计划生成八秒使用七秒，查看第七秒的设计状态和计划使用终点，不把它推断成文件末帧。
- [ ] 指定前段具体输出及动态取末帧方式时，先保留来源和待满足条件，未有真实输出不能登记为已选文件。
- [ ] 需要人工选帧时只保留承接要求及等待状态，可另选明确替代画面，不虚构帧、输出、代号或可用关系。
- [ ] 重开区分起始图和结束图的制作用途与首尾帧的输入用途，选到素材不等于已批准后段输入，不执行实际选帧。

## Comments

### S09a 44 · F-06

起点 34927c75b，34 的分段余量和 40 的局部换图已在树中。合入 da9b8d3c1 时保留 49 的分段正文和两组用例。契约 0a1201416 在 shooting_plans.py 的 SegmentNotes 新增可省略的 bridge，位置沿用镜头、拍法、片段身份，旧资料省略时不补关系。生成客户端的 kind 为 string，后端严格限制枚举。VideoPosition 输入输出同构，统一使用 validation schema 避免生成两种类型。无迁移和执行基础设施修改。

1. 通过。12 秒单镜使用 7 + 5、计划生成 8 + 5，桌面和窄屏重开第七秒第三声已落，尚未转身。文件末帧独立待核对。
2. 通过。前段记录 {"kind":"last_frame","position_id":"door"}，只等待该位置输出。指向后段被拒，方案未变。
3. 通过。切换 {"kind":"manual"} 后只保留已有接点要求，不能附带文件。可改选 {"kind":"alternative","file_id":"本镜图片原件编号"}，要求同镜已有图片安排并复核项目原件。错误来源 409。直接拆合和智能接点涉及已指定来源时先要求解除，防止误移或丢失。
4. 通过。另建起始图、结束图及带合成 PNG 的独立图片，后段 references 仍为空，重开标明未批准后段输入。未实际选帧，无自动输入、代号、画布、任务或媒体制作。文件后续失效与重新解析留 45，视频正向对照另验。

首败依次为 bridge 未知 422，错误前段 200，浏览器找不到来源控件。类型检查发现 kind 无法收窄、数组 at 超出目标版本，改按特有字段识别并使用索引。拆分按钮仍可用的反例修复后通过。智能保护初用两段命中既有接点数量校验，首次复验 1 败 16 过，改用三段核对 409 原因。首次 pylint 缓存不可写，指定票树缓存后通过。Vite 既有警告仍在。

无 .env 隔离树，Python 3.12.7，backend 下 uv sync --offline --frozen，根目录 Node 24.22.1，pnpm --dir front install --offline --frozen-lockfile。backend 下 tests.agent_validation.test_shooting_factory 的 workload(Replies(), provider_handler=observe) 取隔离 client.get('/openapi.json', timeout=80) 成功后写 front/openapi.json，根目录 pnpm --dir front run openapi:gen，去除无关空行。同步后重取字节一致。
backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_margin.py tests/directing/test_plan_video.py tests/agent_validation/test_plan_split.py tests/agent_validation/test_plan_handoff.py 共 19 过，含既有受控接点回归。PYLINTHOME="$PWD/.venv/pylint-cache" .venv/bin/python -m pylint app/services/chapters/plan_video.py app/schemas/studio/shooting_plans.py 10 分。
根目录 pnpm --dir front run typecheck 及 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{ShotVideo,SegmentEditor}.tsx 通过。确认 37144、38144 空闲，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --bridge 通过，章 8776b7a1、方案 4435c6ab、镜 e6c64a99 修订 8，切换三种来源逐次独立重读，监测计数无额外请求。四轮浏览器临时目录和进程已清理。未跑全仓、MySQL、实际服务，真实语义与费用未验，未观测用量未知。
