# 12: 外部素材参与制作

**What to build:** 将实拍内容用于指定位置，区分纯参考，不伪造运行记录。（S10a 用户故事 23、33、103）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　B-05、H-01

- [ ] 将实拍图片、视频经独立内容卡指定为某个位置的外部成果，另保留一份仅供生成参考的上传文件。
- [ ] 同一位置可同时有外部来源和卡片尝试。重开能区分用途和来源，无虚构的运行、模型、参数或生成费用。
- [ ] 外部来源已满足的位置可不建生成卡。纯参考上传不计入镜头成果，撤销该处使用不损坏原件。

## Comments

复用 09 的制作位置与本票已确认的真实浏览器、公开保存和重读、隔离 MySQL 与文件存储边界。用户通过独立内容卡明确指定外部来源。a8fc63b82 为 ShotProductionPosition 增加可省略的 external_sources，例如 [{"card_id":"photo","file_id":"f1"}]。固定卡和文件，权限与保护沿用内容卡。兼容旧文档，保留 14 的 video_plan，无迁移。在独立树无 .env 环境加载 app.openapi() 经 JSONResponse 导出，运行 pnpm --dir front run openapi:gen，核对仅 ShotProductionPosition、ShotExternalSource 两个 schema 变化并排除无关格式改写。

首次浏览器定位命中两个起始图按钮，限定制作位置后复现缺少“指定外部成果”。独立章节画布 bc096447a54955f49cfaa4eb871bca55 验证红图和生成尝试共享起始图位置，视频占用无生成卡的整镜位置，蓝图仅作生成参考。重开只读和解除使用后下载红图原字节通过。三份在用文件删除均返回 409。错误用途、文件不符、缺卡、重复来源四次保存均为 422 INVALID_EXTERNAL_SOURCE。文本、媒体与验收实收均为空。补测复现生成控制缺少外部来源，修复后蓝图仍在输入区正常展示，断言区分参考输入与外部成果。

复验用 Node 24、Chrome、ffmpeg 和新建 MySQL 8.0.39 空库，端口 29312、28312，设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 指向 jellyfish_check_s10a12_ 前缀本次隔离环境，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 node front/tests/shotExternal.browser.mjs。backend 运行 tests/test_generation_canvas_shot_productions.py 普通环境 18 通过、2 跳过。另在独立 MySQL 新库依次运行 python -m tests.isolated_mysql migrate 和 python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_shot_productions.py，20 通过。pnpm --dir front run typecheck 通过，node --test front/tests/canvasOperations.test.mjs 15 通过。

不代签 B-05、H-01。多结果浏览、外部音频、正式选片仍待 53、54、56。跨项目撤权、真实费用、窄屏和主题矩阵未在本票单验。

最终画布 7c3323bc0f29535981a8251758be5ec4 通过，生成控制列出外部红图和视频，纯外部位置无缺卡提示，蓝图只出现在生成卡输入中。单独检查两个后端模块时 narrative.py 已有第 33、38 行 Pydantic model_fields 报 E1133。
按项目范围复验 python -m pylint --persistent=n app 通过，10.00/10。
