# 13: 备选拍法

**What to build:** 为整镜或连续范围另排独立拍法，阻止不明确的交叉替代。（S10a 用户故事 22、24、108）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　从真实浏览器走画布公开入口、隔离后端及 MySQL。用合成内容核对界面、正式保存回执和另一获准会话重读，纯编辑、查看和重开零推理。

**规格对照**　B-06、H-06

- [ ] 分别为整镜、一个片段及连续多段定义替代范围，备选可独立分段和安排制作位置。
- [ ] 同一拍法的重复试验仍属原位置，不因提示词或模型相近擅自建立、合并拍法。
- [ ] 交叉、嵌套或部分重叠导致替代范围不明时先提示整理，放弃处理保留原段顺序。
- [ ] 重开能分别查看当前和备选安排，编辑备选不切换正式拍法，不改原位置的决定。

## Comments

S10a 复用 09 的真实浏览器、保存回执及另一获准会话重读，37 的公开受理、查回与运行历史。首败为保存 alternatives 返回 422，随后 6 组歧义或无效范围被接受。契约 623960251 增加镜头内独立备选身份，整镜显式用 whole，非空数组引用当前连续视频片段。同范围允许多种拍法，不同范围不得交叉、嵌套。旧文档无新增必填项，无迁移。8000 已被其他进程占用，从本树隔离加载 app.openapi() 经 JSONResponse 导出，pnpm --dir front run openapi:gen 重新生成，核对仅 ShotDesignCard、ShotAlternative、CanvasRunProduction 三个 schema 变化。

backend 运行 tests/test_generation_canvas_shot_productions.py 普通环境 18 通过、2 跳过。首次隔离 MySQL 碰到合并期间测试冲突，已保留双方断言。合入 627b6f6b6 后在 MySQL 8.0.39 新空库用 python -m tests.isolated_mysql migrate 后运行 python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_shot_productions.py，20 通过。卡片转移和解除后查回保留原备选身份。uv run --no-sync pylint app 10/10，缓存写入受限。首次类型检查发现缺失 RetainedInputs，恢复后 pnpm --dir front run typecheck 通过。

浏览器首败为缺少添加备选拍法入口，补验关联时未找到备选 2 的起始图。复验用 Node 24、Chrome、空 MySQL 8.0.39，端口 19313、18313，设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 指向 jellyfish_check_s10a13_ 前缀的本次隔离库，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，执行 node front/tests/shotAlternatives.browser.mjs。画布 c10abd44b1c75805a6491271eced036d 通过整镜独立分两段、连续两段另排一段、单段另排起始图、歧义放弃不改原顺序与只读重开。be932a75e80e59e184fc39fe98947bb4 和新库冷启动 dda54663c7b9537e9b2ce0f758ab2e2f 另验关联位置和生成控制，文本、媒体及验收调用均为空。

同位置重复尝试沿用 10 的证据。本票未单独组合验证备选内多卡或重排，未验真实方案交付、主题和窄屏矩阵。选片、临时试看、正式切换与切回仍待对应票验证，不签收 H-06 全场景。
