# 10: 关联已有尝试卡

**What to build:** 三个入口维护同一归属，一处可有多张尝试卡，歧义先选择。（S10a 用户故事 16、22、34）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　从真实浏览器走画布公开入口、隔离后端及 MySQL。用合成内容核对界面、正式保存回执和另一获准会话重读，纯编辑、查看和重开零推理。

**规格对照**　B-05、C-06

- [ ] 分别从连线、镜头详情和生成卡关联既有制作位置，三处可查同一归属，重复操作定位原关联。
- [ ] 用途唯一时可直接确定，有歧义时选择具体位置，取消不落下半条关系。
- [ ] 同一位置允许两张尝试卡，各自仅归属一个镜头，重开保留两份独立输入。
- [ ] 关联本身不采用素材、不改变生成依赖排序，也不将之前的运行归给新镜头。

## Comments

S10a 复用 09 公开边界。API 覆盖保存、重读、旧归属和错配拒绝，无法证明拖线及弹窗行为。浏览器覆盖三入口、授权重开及零推理，不覆盖真实方案交付、历史拍法归属和外部文件。此前置 09 的位置已可独立保存、重排和跨会话重读。

首败为合法 position_id 保存 422，加入字段后发现悬空与用途不符位置均错误返回 200。407e3c028 新增 ShotProduction 可选 position_id 并校验本镜用途，兼容省略，例 `{"model_card_id":"img1","role":"start_frame","position_id":"p1"}`。无迁移。8000 已占用，从工作树 app.openapi() 隔离导出，仅 ShotProduction 不同，运行 openapi:gen 同步客户端。后端 test_generation_canvas_shot_productions.py 9 项通过，补验授权关联前后已有运行公开记录不变的单测通过。该读口未包含历史镜头身份，不能据此签收 11 的受理时归属。

浏览器夹具先因遗漏固定原文被拒，保留原文后拖线等不到「选择制作位置」。实现后发现桌面生成卡没有「关闭详情」按钮，改用共享 closeCanvasDetails。使用空隔离 MySQL 8.0.39 库（jellyfish_check_s10a10_ 前缀，35310）设置 CANVAS_BROWSER_DATABASE_URL、CANVAS_TEST_PYTHON 和 CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，Node 24 运行 `node front/tests/shotAttempts.browser.mjs` 通过。Chrome 画布 92976825afef525b950606b6c2b85101，拖线取消、再次拖线定位、镜头详情与生成卡分别关联，三卡均指向起始图 first，另一只读会话重开保留三份正文，未新增素材线，文本、媒体与验收调用均为零。canvasOperations 15 项、前端类型检查与 schema Pylint 10/10 通过。唯一位置自动预选及视频尝试未单独浏览器验证，转移解除和外制另验。
