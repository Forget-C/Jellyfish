# 23: 一次性要求待定与归位

**What to build:** 拆镜后闪光归属不明时保留待办，手工指定后只出现一次。（S09a 用户故事 43、44、55、61）

**Blocked by:** 22

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　C-03

- [ ] 将只闪一次的要求置于两个新镜边界，无法判断归属时在本次拆分保留一个可定位待办，不能丢弃、复制或报完整。
- [ ] 关闭重开后仍可从待办看到原要求、相关新镜和未覆盖处，其他已明确要求的分配不丢失。
- [ ] 人工指定前镜或后镜后，覆盖结果恰好一次，另一镜无多余闪光，已解决项退出待办。
- [ ] 未指定、取消和手工指定均无智能请求，单独请求建议的授权与采用由后续智能调整流程处理。

## Comments

### S09a 23 合成方案实测

22 已在 c9bc74541 合入，实施 521d35b90，9cd1332a4 同步集成 2fe709334。沿用已确认的方案 PUT、GET 与真实浏览器，不按自由文字猜测发生次数。以已落实的结构化声画时机为准，镜内起点未填或与切点相等时，未明确指定归属则暂存原说明。ShotSplitRecord 新增可选 unassigned_cues 供回看拆分当时的情况，当前待办仍从 shot_issues 核对，旧记录按空值读。沿用方案 JSON，无迁移。本树 TestClient 获取 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，去除无关尾空行。合并时重新获取规范，核对相对集成只变更 ShotSplitRecord 和 SplitShot 说明。

- 23.1、23.2　无模型 V1 首败为两组期望一条待办均得到零条。修后 3 秒转身在第 1 秒拆分，门外闪光要求与原说明、两个新镜 UUID 均可回读，两镜尚无落实，缺口只报一次。22 的明确设计后镜分配仍通过。
- 23.3　镜内起点 1 秒和未填分别指定前镜、后镜，经原有 apply_design 保存回读，只有目标镜 here，闪光缺口退出。backend 运行 `uv run --frozen pytest -q tests/agent_validation/test_plan_{constraints,split,shots}.py` 的等价虚拟环境命令，12 过，3 项受控提供方本地监听被沙箱拒绝。允许本地监听后单跑 test_plan_shots.py 全部 5 过。
- 23.4　根目录 Node 24.22.1 运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planConstraints.browser.mjs --flash`，端口 37123、38123。首败为拆镜预览缺少待定提示。补后章 09580e88、方案 0cbe6c4d 修订 5，关闭重开看到两镜与原说明，取消本镜调整 GET 不变，指定后镜后无多余闪光。身份准备后 analysis、direction、media 请求计数无增量。未验证自由文字语义、真实费用、主动建议及视频正向对照。
- 合入后 `uv run pylint app` 10.00。ShotSplit 的 ESLint 初报两处宽松空值比较，改用数值类型判断后单文件 ESLint 和 `pnpm --dir front run typecheck` 通过。浏览器实测在等价类型判断修订前。
- 51e864338 合入 bfb43099b，唯一冲突 front/openapi.json 按本树重新生成。与 bfb43099b 的规范仅替换为本票两项 schema 后逐值相同。重跑 constraints、split 两文件 10 过，类型检查通过，最终类型判断下 --flash 浏览器通过，章 3bbd4834、方案 307bbf8a 修订 5。
