# 09: 局部沿用原稿镜头

**What to build:** 复用原稿已定镜数、顺序和要求，未编号剧情可定位或提出补镜。（S09a 用户故事 23、24、25、26）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　B-03

- [ ] 分别从逐镜原稿及混合原稿进入，按已采用剧本的映射显示原稿镜号、实际出处、沿用和重做范围。
- [ ] 沿用部分保留明确镜数、顺序、时长、拍摄要求及人工安排，只补缺失细节，受保护要求改变前须核对。
- [ ] 在两个编号间放入未编号剧情，能定位到实际承担处或明确的补镜建议，未处置前不能记为已覆盖。
- [ ] 取消重做再重开，未选位置与原安排不变。原稿和原文只供追溯，事实或分场问题返回章节。

## Comments

### S09a 本票实测

依赖 04 已在 69ccbe3a5。沿用公开方案 PUT、GET、隔离浏览器入口。42042bdf7 以正式条目及转换时的原稿镜号出处分组，未映射的手写条目按条目 ID 区分。原文只追溯，重做从现有人工镜头起步。方案的可选 PlanShot.redesigned 标记主动重做，PlanSave.confirm_original 仅确认所见修订的本次修改。无迁移，不改共用 ShotContent。29d6f7108 合入 7c9e100c0 后，通过本树 FastAPI TestClient 重取 /openapi.json，与集成版仅上述两项 schema 有差异，已运行 pnpm --dir front run openapi:gen 并去除无关空行。

- 09.1、09.2　在 backend 运行 `.venv/bin/python -m pytest --noconftest tests/agent_validation/test_plan_originals.py tests/agent_validation/test_plan_shots.py -k without_model -q`。首败为 07 条目写成 08 返回 200，修后 422。追加多编号同时提交反例，首败为未经确认并镜返回 200，修后 409。两种剧本改时、调序、重复和删除未经确认均 409，明确重做仅改 07，08 重读逐字段不变。最终 4 项通过，另 3 项不在无模型筛选内。两处生产 Python 文件 pylint 10.00/10。
- 09.1、09.3、09.4　在根目录用 Node 24.22.1 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planOriginal.browser.mjs`，37109、38109，隔离 SQLite 与媒体目录。首败为无沿用入口，补实现后取消按钮定位失败，补无障碍名。合入集成后通过。章 6806bec8，逐镜 6d08561c 和混合 ee30230f 逆序选择 08、07，保存后顺序 07、08，时长和晨雾要求保留。未编号汽笛显示补镜建议，未关联任何镜头。重做改成 7 秒后取消，重开与原回执完全相同。无额外分析、设计、媒体调用。类型检查 pnpm --dir front run typecheck 通过。随后仅修改服务端未经确认合并多编号条目的规则，浏览器使用已确认的单编号保存，未重跑。
- 样本使用正式剧本保留的 attributes，未联验自动转换多行共用同一出处、真实语义、真实费用和全阶段视频正向对照。手动校验不替代独立审查。

### 合入 07 的 926b1f43b 后复验

保留原稿入口与预计总时长显示，合并双语文案，从本树公开入口重建 OpenAPI，相对 926b1f43b 仅 PlanShot、PlanSave 改变。上述无模型命令加 tests/agent_validation/test_plan_timing.py，并用 -k 'without_model or sound_lead_and_overlap'，5 项通过，4 项未选中。两处 Python 文件 pylint 10.00/10，前端 typecheck 通过。原稿浏览器重跑两组通过，章 f26d9619，方案 98045b54 和 4c45c6eb。
