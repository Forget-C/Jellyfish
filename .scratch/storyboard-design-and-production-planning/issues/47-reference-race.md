# 47: 文件使用与移除竞争

**What to build:** 交错选用、解除及移除同一文件，核对隐藏使用、跨镜引用与失败回滚。（S09a 用户故事 100、124）

**Blocked by:** 40

**Status:** ready-for-agent

**验收边界**　用同一公开业务入口、共享的隔离 MySQL 和隔离文件存储交错操作。对照 S12a 使用记录、正式回执、独立重读和原件状态，不清理实际数据。

**规格对照**　F-08、I-08

- [ ] 用同一原件建立多镜、不同参与者及在途使用，独立重读核对具体原件、成员、用途和仍受保护的范围。
- [ ] 交换正式新增引用与文件移除次序，成功选用的原件不能消失，已移除或资格不符时新增失败且不落下空引用。
- [ ] 解除单处、改默认、重排及替换失败后核对其余使用，隐藏或在途依赖仍受保护，核不清时保留原件。
- [ ] 预览、临时勾选和未知输出不新增正式使用。失败保留旧指向与保护，跨模块历史释放另交 S12b。

## Comments

### S09a 47 部分验收

起点 f36757ed4 已含 40。5e32df6b4 独立增加 FilePlanLocation.position_id 可选字段，示例 dial。未指定时沿用既有响应。b802c81cf 首轮实测，b3b87c12a 同步 a1b55cd70 的 45 后复用 production_images 及放弃预览，制作位置不再借用对象编号，非对象用途保留原契约空字符串。视频主备安排按图片来源成员和片段列出，正文只取正式 references。未新增文件机制和迁移。

1. 部分。32 图片位置保存后文件详情首败 0 个位置，预期 1。正文首败 0/2，视频 --uses 首败 0/2。修后两镜同图各自可查，两位同名成员右侧体态、左侧主体均在正文位置 portrait，镜头卸图后正文仍有两处并阻止移除，放弃预览可重读。视频共用一张图时两位成员均列出。分开样本，未在同一原件叠加在途任务或独立 S12a 跨阶段记录。
2. 样本通过。公开上传项目 PNG、PUT 正式位置、DELETE 项目归属、独立 GET 方案与原件。保存后移除 409，先移除再替换 409 且旧指向保留。隔离 MySQL 双线程同步发起保存和移除，首轮 299c4b6d2 加票树修复得 [200,409]，保留 0a04d300。同步 45 增加多镜后 [409,200]，保留 bb28ff1e。两次胜出原件再移除均 409。仅核对项目归属和删除冲突，未做实际字节清理。
3. 部分。共享原件两镜换序后仍有两处，第二镜解绑定后只余第一镜，失效原件不能替换。成员换序、场次改默认、动作替换失败、正文独立保留已验。无权查看和在途任务同时阻止移除、核不清反例未在本票合样验证。
4. 部分。--uses 临时选择位置为空，--follow 固定保留、动态等待为空、重新绑定后图片安排和动态承接各一处。未验证所有未知输出，跨模块历史释放留 S12b。

无 .env 票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 内 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 的 tests.simplification_baseline.workload(iter([])) 隔离 GET /openapi.json 成功后写 front/openapi.json，pnpm --dir front run openapi:gen，去除生成器空行。同步后与集成契约深比较仅 FilePlanLocation。pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/files/components/FileOwnership.tsx 通过，沙箱 typecheck 环境 Node 18.20.8 有引擎版本警告。

MySQL 8.0.39 空容器仅绑定 127.0.0.1:37147，使用合成口令。每次新建空库 jellyfish_check_s09a47 加独立后缀，设置 JELLYFISH_TEST_MYSQL_URL=mysql+aiomysql://用户:口令@127.0.0.1:37147/库名。backend 内分别 .venv/bin/python -m pytest --noconftest -qs tests/agent_validation/test_plan_file_race.py 与 tests/agent_validation/test_plan_staging.py，各 1 过，不复用同一已填充库。共享 workload 允许内存图片 API 与已校验的本机隔离 MySQL 组合，仍要求空库、无 .env。首轮沙箱绑定端口拒绝后获准重跑。容器已停止并自动清理。

根目录各自空闲端口 37143/38143 与 37145/38145，CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs 分别追加 --uses 和 --follow。复验章 04821267 / 方案 8124e814 与章 e041976c / 方案 7785fd7b 均走到末尾任务与媒体计数检查，输出过滤未保留 node 独立退出码，Vite 既有警告。三处浏览器临时目录和端口已清理。全量回归及视频正向对照交阶段统一验证，真实模型语义、费用未验，未观测用量未知。

backend 内 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{file_race,staging,still,margin}.py tests/directing/test_plan_video.py 共 16 过，uv run --offline --frozen pylint app --persistent=no 10.00。
