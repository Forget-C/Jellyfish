# 24: 相邻镜头合并与拍法冲突

**What to build:** 按调序后的相邻范围合镜，兼容拍法按阶段保留，冲突可调整或取消。（S09a 用户故事 41、45、46、47）

**Blocked by:** 05, 07

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　C-04、C-05、C-06

- [ ] 甲乙丙顺序下不能直接合并甲丙。调为甲丙乙后仅取甲丙当前内容，乙保持原样，不能连续表达时说明限制。
- [ ] 合并后保留两个原镜的对应、剧本出处和跨场联系，兼容的两个阶段拍法按实际次序呈现。
- [ ] 固定机位与跟拍互斥时可改选、调整、重设或取消。不自行舍弃人工决定，取消后重读仍是原稿。
- [ ] 检查总长、停顿、跨镜台词和并行动作，估时不覆盖硬限制。确认重开可见新镜与剩余镜，手动操作无模型调用。

## Comments

### S09a 24 相邻镜头合并实测

05、07 已在起点 2fe709334 合入。55fd9c3de 实施，a65a63fe1 合入 bfb43099b。沿用已确认的方案 PUT、GET、浏览器与无模型 V1 边界。PlanSave.merge_shots 提交两镜顺序、新编号与人工确认的拍法，PlanRead.shot_merges 记录合并时两镜快照，使用原方案 JSON，无迁移。

- 24.1、24.2　公开接口首败 422，原契约不识别合镜。修后甲乙丙直接合甲丙 409，调为甲丙乙后两场 gate、mill 和两份原镜保留，画面「关门 → 转身」，乙镜完整不变。两个阶段各两秒，画面与停顿重叠，后一停顿移到第三秒。超出阶段人工时限或两套不同调度 409，空白拍法 422，GET 原稿不变。
- 24.3、24.4　根目录 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planTiming.browser.mjs --merge`，37124、38124。首次上游身份分析回读仍 running，复跑找不到与下一镜合并按钮。实施后章 50d78aa6、方案 4c2cc643 修订 5。固定机位和跟拍不同，未选择时不能确认，取消后重读原稿不变。输入「先固定，再跟拍」确认并重开，跨镜对白「等我」「，别」均可见，第三镜不变，明确总长与预计均六秒，analysis、direction、media 计数无增量。
- backend 执行 `.venv/bin/python -m pytest -q tests/agent_validation/test_plan_{merge,split,timing,shots,staging}.py tests/directing/test_plan_video.py`，18 过 5 项沙箱禁止绑定本地端口，授权后同命令追加 `--lf` 五项通过。后补超时与调度反例，test_plan_merge.py 三项通过。修改模块 pylint 10.00，用户缓存目录写入受限。TestClient GET /openapi.json 后 `pnpm --dir front run openapi:gen`，剔除无关空行。合入采用入口时并行生成早于 JSON 写完，首次解析失败，写完后重新生成至临时目录，忽略空行与合并结果无差异。合入后 test_plan_merge.py 三项及 `pnpm --dir front run typecheck` 通过。
- 对自由文字不推断连续性，不同拍法由创作者明确决定。局部决定冲突或不同调度须先在原镜核对，阶段时限保留于快照，两个阶段均有上限时合计上限。调序跨场与超时反例仅走接口，浏览器验证对白和人工改写，未逐项点选拍法预设。未验证真实语义、费用和视频请求正向对照。
- 合入后浏览器同命令复跑通过，章 7a3faa34、方案 e7d49eb1 修订 5。
- 0594b821d 合入 cd4e8061c，重新从 TestClient 生成 OpenAPI 消解单行冲突，临时客户端与提交版忽略空行无差异，typecheck 通过。扩展单次闪光测试，拆后明确归前镜、后镜各一例，再合并仍仅一次且原说明保留。backend 执行 `.venv/bin/python -m pytest -q tests/agent_validation/test_plan_{constraints,merge,split}.py`，13 过。浏览器 --merge 复跑章 2d671d52、方案 48687307 修订 5 通过。
