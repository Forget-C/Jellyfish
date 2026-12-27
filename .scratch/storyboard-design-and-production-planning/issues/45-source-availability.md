# 45: 固定、动态与待素材引用

**What to build:** 来源就绪或失效时只复核相关位置，固定图不漂移，不自动改稿或制作。（S09a 用户故事 91、95、98、100、108）

**Blocked by:** 44

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-01、F-07、F-08

- [ ] 用获准已存素材和缺失来源分别检验固定选图、明确动态跟随及待选承接，能查当前依据和解析状态。
- [ ] 默认图、来源或顺序变化时固定图不漂移，动态引用仅按明确规则重新解析，失效或暂不可读的位置提供核对入口。
- [ ] 来源就绪只复核实际受影响的位置，已采用设计不改变，无自动编写、改稿或媒体启动。
- [ ] 实际使用对应具体原件，等待中的未知输出不虚报引用。尚无真实产物的后续绑定单列待验。

## Comments

### S09a 固定与动态承接

44 已在 63369e842。5ea31ee6e 扩展 SegmentNotes.bridge，示例 {"kind":"follow_still","still_id":"light"}。仅在本镜主拍法图片位置解析，排除外部制作。原三种来源兼容，未知字段仍拒绝。不迁移数据库。同步 43、50 到 388783275 后两次从隔离 API 重取契约，生成差异仅 FollowStillBridge、SegmentNotes 与导出，无关空行保留。

1. 通过。沿用 44 的按前段位置等文件末帧、等待人工、固定替代原件，新增显式跟随图片位置。V1 首败为未知动态来源 422，修后无对应位置 409，有位置无原件可保存重开。浏览器初次缺动态选项超时，补选择及状态后通过。
2. 通过已存样本。解除图片安排后固定替代图仍为旧 ID，标明来源需核对，删除原件返回 409。动态跟随空位置等待，重新指定项目已存图后仅指定接点显示原件。可在接点展开核对，加载失败可重试或改选。未模拟存储瞬断。参与者默认图与显示排序变化沿用 39、46 固定引用证据，未联验 S05b 造型。
3. 通过。解除和重新绑定都逐次重读，所有视频安排、镜头与已存正文集合保持不变。本样本无已写正文，未额外调用模型或制作媒体。桌面和 375 宽重开通过。未验证真实语义、费用与真实制作，未观测用量未知。
4. 已存原件通过，真实视频输出和选帧仍待下游联验。首次文件详情 0 处而预期 2 处，f4640a29e 将图片安排、固定及动态承接纳入文件用途与放弃预览。固定图解除一处仍有一处，换成动态等待时 0 处，绑定后 2 处。后段实际输入保持空列表。视频输入、正文引用、制作位置专用字段及 MySQL 竞争由 47 联验。

无项目 .env，Python 3.12.7，Node 24.22.1。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile，首次沙箱缓存无权写入，获批离线复跑通过。backend 下 tests.agent_validation.test_shooting_factory.workload(Replies(), provider_handler=observe) 取 client.get('/openapi.json', timeout=80)，响应完成写入 front/openapi.json 后根目录 pnpm --dir front run openapi:gen。pnpm --dir front run typecheck 和 pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/ShotVideo.tsx 通过。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{margin,still}.py tests/directing/test_plan_video.py 共 14 过。根目录核空闲端口 37145、38145 后 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --follow，章 2dcc561d、方案 a9185c14、镜 4681af39 修订 11 通过。既有 Vite 警告。共享文件使用查询变化需阶段全量复验。

追加 --follow 验证原件实际解码和移除镜头。首败为移除后仍有两处历史引用。补当前镜头过滤后章 eaa68cd3、方案 b7c3280f、镜 be24d2f0 修订 11 重开，展开核对指定 ID 的图片可解码，删除镜头后文件详情与放弃预览均为空，外发计数无增量。上述 14 项后端复跑通过，backend 下 PYLINTHOME="$PWD/.venv/pylint-cache" .venv/bin/python -m pylint app/services/{chapters/{plan_deletion,plan_video},studio/plan_references}.py app/schemas/studio/shooting_plans.py 10 分。六轮浏览器合成目录和回环服务已清理。文件用途当前以 object_id 标注图片或接点位置，47 合并时改用其新增的 position_id 专用字段，需复跑 --follow。
