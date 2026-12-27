# 15: 手调接点与时长

**What to build:** 拆合相邻片段，保留动作交接，区分预计、使用、生成和实长。（S10a 用户故事 17、30、31、32）

**Blocked by:** 14

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开编辑、保存及预检入口验证，使用隔离 MySQL、文件存储和已核实的模型能力。对照有效输入与诊断，确定性操作不调用模型。

**规格对照**　C-02、C-03

- [ ] 用十二秒走廊镜头将使用时长设为七秒加五秒、生成时长设为八秒加五秒，第三声敲击和转身保留原次序。
- [ ] 分别显示预计十二秒、计划生成十三秒及多出一秒的后期与费用影响。实长有文件后才读取，不把余量算作剧情或自动裁剪。
- [ ] 按时间或动作手定接点、拆合相邻段并改变交接，保留两端状态、对白和镜头意图，不新增故事镜头。
- [ ] 超出可行档位或影响其他段时定位冲突，未决定前保留原安排。手调、取消和重开均不调模型。

## Comments

14 已合入并补验。复用 14 的浏览器与公开编辑、保存、重读和单卡预检边界，可发现拆合丢失、错误档位、越段改动和误调用，无法判定真实表演节奏、成片质量或实际计费。首败在镜头详情「只规划」等待「拆分片段」超时。初次 ESLint 发现宽松空值比较，已改用正数判断。保留原始验收清单。

契约 10149738e 在 backend/app/schemas/generation_canvas.py 的 ShotProductionPosition 增加可选 use_seconds，限视频或片段的正有限数。旧画布省略。同步 front/openapi.json 和 front/src/services/generated/models/ShotProductionPosition.ts，逐项比较只有此 schema 变化。无迁移。合入 12 与 S09a 后需复核共享制作位置的字段、生成客户端和保存重开。

Node 24、Chrome、独立 MySQL 8.0.39 空库 jellyfish_check_s10a15_ 加随机后缀，临时文件目录。复现时设 CANVAS_TEST_PYTHON 为项目虚拟环境 Python，CANVAS_BROWSER_DATABASE_URL 为隔离本机 mysql+aiomysql 地址，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 node front/tests/shotPlanning.browser.mjs，使用 19314 和 18314 端口。合成 planning-default 的 720p 能力为 5、8 秒。画布 dd4a10a819365c03920f798081949629 验证 12 秒走廊拆成使用 7+5、生成 8+5，第三声结束后转身，7 秒生成档阻止保留。公开保存拒绝 0、负数、数字字符串。画布 ba1e5c773b565937ae9b5641a511036f 复验上述操作及合并取消、合并后超时长阻止保留、切回手工合并保存和重读两端状态。文本、验收、媒体均无调用。

已关联生成卡或局部备选范围的位置禁止直接拆合，需先整理关系。未实测有文件时的实长、多种配色、窄屏、真实费用或实际素材生成。实长只读取首张关联卡的首个可用视频文件元数据。智能重排另票处理。前端 typecheck 和 ShotPlanning ESLint 通过。虚拟环境 pytest -q tests/test_generation_canvas_shot_productions.py 18 通过、2 跳过。

画布 3d54163347e8594a8f3ad5b1f2d02dda 追加两段公开预检。通过 API 用已保存的规划参数准备两张合成卡，分别核对第三声敲击与停顿转身、同一保存修订和各自唯一执行节点，读取本修订的配置合计 13 秒。没有提交制作。uv run --no-sync pylint app 10.00/10。

同步 fa06f8c58，保留 external_sources 字段，绑定外部来源的位置也禁止直接拆合。重建 OpenAPI 后去除新增的 use_seconds 属性与集成版逐项相等。画布 2c6557b3b5a95d629e823e80cad35f1e 组合复验上述公开链路、前端 typecheck 及 ESLint 通过。

补验外部视频。相同隔离环境改用 node front/tests/shotExternal.browser.mjs，端口 29312 和 28312。首败在「动态色块 · 实长 1 秒」等待超时，接入逐个外部来源的文件元数据。首次复验在 page.goto 15 秒超时，等 typecheck 结束后按原时限重跑，画布 d7ba3eb71ab15b80b033f0176895f76e 验证 FFmpeg 合成一秒视频实长、拆分禁用、授权与文件保护和零调用通过。最终 ShotPlanning ESLint 与前端 typecheck 通过。生成卡实际输出文件实长仍未实测。
