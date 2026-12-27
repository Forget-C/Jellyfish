# 22: 手动拆镜与内容分配

**What to build:** 依据动作、对白、声音或时点拆镜，保留新旧对应及共同要求。（S09a 用户故事 38、41、42、43、47）

**Blocked by:** 05, 07

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　C-02、C-06

- [ ] 在动作、台词、声音及指定时点分别拆镜，也能按剧本位置说明切点，显示每个新镜的意图、参与者、声画和拍法。
- [ ] 拆后新镜各有稳定指向，保留到原镜和剧本位置的对应，实际适用的共同要求、局部例外和已有设计引用可追。
- [ ] 核对明确总时长、局部停顿、并行动作及跨镜发声，预计变化可见，不能静默删掉冲突内容。
- [ ] 取消保留原镜。确认后公开重读新顺序及承接，未选镜头不变，手动拆镜不调用模型。

## Comments

### S09a 22 合成方案实测

依赖 05、07 已合入起点 43e9f09e8。5254c0da7 实施，a877550c6 合入 07c355698。沿用已确认的方案 PUT、GET，真实浏览器及无模型 V1 边界。一次拆镜按一个切点生成两个独立 UUID，可继续拆。保留原镜快照和原稿、剧本关联及明确时限，调时须单独保存。方案内新增 PlanSave.split_shot、PlanRead.shot_splits，沿用原 JSON，无迁移。用本树 TestClient 请求 /openapi.json，根目录执行 `pnpm --dir front run openapi:gen`，核对仅上述两项 schema 和 SplitShot、ShotSplitRecord 变化，去除生成器无关空行。

- 22.1、22.3　无模型公开接口首败 422 拒绝 split_shot，补后动作、声音、时点、剧本位置四组通过。5 秒雨声，第 1 秒起停 2 秒，第 2 秒起动作 2 秒，切为 2 + 3 秒，停顿分别 1 秒，后镜动作从零开始。遗漏部分原时段初次误收 200，增加校验后漏段、改时限、改总时长和换出处均 422，退役、重复、已占编号均 409，失败仍能用原修订提交。对白由真实浏览器明确首段末字，不按语速猜字位。
- 22.2　夜入工厂公开回读两镜各有袖口和握柄设计，门框遮挡例外仅后镜，第三声由原 3.5 秒变成后镜 1.5 秒。原先测试直接取前镜 cue_start 报 KeyError，按空值省略契约更正。backend 执行 `uv run --frozen pytest -q tests/agent_validation/test_plan_{split,timing,shots,staging}.py tests/directing/test_plan_video.py`，21 过 1 败，修正后单跑 `uv run --frozen pytest -q tests/agent_validation/test_plan_shots.py::test_night_factory_design` 通过。已有 other_id 字符串序列化 UUID 警告。应用全量 pylint 10.00。
- 22.4　根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planTiming.browser.mjs --split`，37122、38122。首次生成客户端换行触发 Vite 重载导致建章超时，独立复跑首败找不到拆镜按钮，实装后仍需显式可访问名称避免双字按钮空格。修后章 863200ca、方案 2d4bc9b7 修订 5。取消后 GET 完整不变，确认后重开，首镜「等我」分为「等」「我」，后镜画面手松开，其他两镜原值，总时长和预计均为 6 秒。受控身份准备后 analysis、direction 和 media 计数无增量。类型检查首次草稿 UUID 推断过窄，改用生成的 PlanShot 后 `pnpm --dir front run typecheck` 通过。
- 文字描述、人物调度由创作者分配，程序核对结构化时段、字位与交接，无法判断自由文字中的动作次数。除对白外的切点组合用 API 验证，未逐项走浏览器。未定单次事件另见 23，未验证真实语义、费用与视频正向对照。
- 合入后同命令重跑浏览器和类型检查通过，章 e09f1e9f、方案 b7ad58e5 修订 5。
