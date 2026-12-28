# 14: 跨镜声画与剧情事实

**What to build:** 保留跨镜对白、三声敲击、转身和人物认知，不从转交推断所有权。（S09b 用户故事 42、45、46、47）

**Blocked by:** 13

**Status:** ready-for-agent

**验收边界**　按 F809 在真实浏览器经公开 API、隔离后端与数据库使用人工核定成果，核对用户操作、正式回执和独立重读。交付本身不调用模型或发起媒体制作。

**规格对照**　C-05、C-06

- [x] 将前两声敲击与第三声分配到相邻镜头，第三声后才转身。交付后按位置核对次数、停顿和声画时序。
- [x] 一句对白经过说话人、听者和环境，保留发声者及跨镜范围，切画面不重播整句，镜外交接只发生一次。
- [x] 用工程师眼镜经林渡转交、阿旧误解的片段核对持有、转交、所有权、人物认知和观众所知，不新增事实。
- [x] 交叉叙事、回忆、空镜及暂不揭示的人物保持原意，能查实际采用的设计与约束，不额外调用审查模型。

## Comments

- 从 d00e15b2f 起步，依次快进到 be68b4c71 和 a20f4db49。补全合成人物关联和逐项声画范围后，首交画布 09b5d122 独立重读的三镜均缺本镜发声者和对白片段。固定方案已有 ShotTiming 后，画布详情仍缺片段、停顿和次数标注。现共用方案只读声画展示，标出场首偏移、镜内起点、时长、重现和反应依据。旧画布缺少估时时不回推。
- bash /private/tmp/s09b14.sh front/tests/planContinuityDelivery.browser.mjs，Chrome 37114/38114、隔离后端、实际 Worker、本地受控端、临时 MySQL 和独立文件目录。章 5524eee4，方案 c2504362 修订 8，依据 44212081。可见入口选场并首交到画布 b4ea9326 修订 1，卡 37684328、08d48edc、57ab07e0。独立会话重读方案、回执和画布，核对第一镜第 0、1 秒两声，间隔 0.5 秒，第二镜第三声 0.5 秒结束、0.6 秒转身。林渡对白分三段至听者、空镜。眼镜只在镜外交接一次，保管人、工程师所有权、阿旧误解和观众所知分别保留。仅两位已指定角色、场地、原文和三镜，未新增身份或事实卡。已切换三种配色、查看桌面和 375px 详情，未横向溢出。样本准备任务 0 到 1、分析 1 次，方向与媒体 0 次。交付前后任务列表与受控请求无增量。未使用真实模型或制作媒体，未观测用量未知。
- 同脚本运行 front/tests/planTiming.browser.mjs 通过，方案 1f4d8bb5 修订 5。隔离 FastAPI TestClient 导出 OpenAPI 后 pnpm --dir front run openapi:gen，差异仅 DeliveredShotBasis。前端 typecheck、两处 TSX 的 ESLint、独立 workbenchUi.browser.mjs、git diff --check 通过。完整 test:workbench-ui 套件在 chapter-semantic 因默认 Python 缺 uvicorn 中断，未全量复验。后端 uv run --frozen pytest -q tests/test_tenant_access.py tests/test_tenant_requests.py tests/test_tenant_writes.py 为 15 通过 2 跳过，uv run --frozen pylint app 为 10.00。保留既有 CSS 嵌套、动态导入、Node 弃用提示。跨场长镜沿用 13 验收，未单独联验带声画的增量补镜、文件引用或媒体播放。
