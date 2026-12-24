# 30: 入库变更与复制中断

**What to build:** 核对后换图须重新确认，复制中断回滚，重复提交只产生一份副本。（S05a 用户故事 61、64、67、68、74）

**Blocked by:** 27

**Status:** ready-for-agent

**验收边界**　经同一公开接口、隔离后端、隔离 MySQL 与文件存储补验，按各端回执和正式重读判定。用隔离存储制造复制中断，多客户端补验交错第 3、4 类。对照规格样本 G、H。

- [x] 两端同时对同一制作角色入库，覆盖首次成功回执丢失及重试。每名角色只对应一份现存副本，既有副本不被再次复制或覆盖。
- [ ] 预览后分别替换档案照、调整默认选择或使访问条件失效。提交发现实质变化时保留输入并要求重新核对，不把前后两次选择拼成一个入库结果。
- [x] 在多图复制中途使隔离存储失败，核对来源文件可访问、没有可误用的半成品或错误的已入库状态。清楚区分本次未引用副本与已有原件。
- [x] 恢复后重试，逐项比对目标成员数、实际文件内容、角度和主图。新会话能查到同一个完整结果，未多出独立演员。

## Comments

基于 95bf9d99d，合入 28 后实施 d6b3b12ad，再合入 25a85aaf9 得 225c52708。未改迁移，`python -m alembic heads` 唯一头 cf3748a06216。

- 通过真实公开接口复现，预览后更换同视角默认图，旧清单提交原返回 201。增加可选 `expected_profile_images`，角色确认页提交预览的有效档案照成员、文件、角度、主图及默认标记，旧客户端省略时沿用锁内当前档案。换默认、改主图和替换同一成员文件均复验为 409。已有副本先核权后复用。
- 隔离存储首次未开启图片测试开关，故障未注入，两轮返回 201。启用 PORTRAIT_BROWSER_FIXTURE 后第二张原图读取失败返回通用 500，改为提示核对重试的 503。S02d 17、24 要求未登记对象保留清理宽限，本票只验证该对象未登记且不可下载，不直接删存储。并发提交后忽略其中一端成功回执内容，在新会话重试并核实副本，未模拟传输层断网。
- 每轮专属新库 jellyfish_check_s05a30_ 加唯一后缀，MySQL 8.0.39、Node 24.22.1、Chrome、真实 Worker、隔离图片目录。按票据端口 15130、18130、33130 设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL、CANVAS_BROWSER_MYSQL_STARTUP_MS=150000 和独立 JELLYFISH_BROWSER_OUTPUT 后运行 `node front/tests/publishRecovery.mysql.mjs`。页面提交内容与预览逐项一致，503 后保留副本名。样本 b2e75964-e540-43cd-80d7-39140829dc40 的未登记文件 49f743a17bb44f4e840a8dd97da45a2e 下载 404，角色未绑定副本。恢复后原图均可下载，两端重试得到演员 b5cfd544bf7e425c87c7954bf26d6b31，三张独立副本字节、角度、主图和默认一致。源主图再变更、以另一名称提交仍返回原副本，原副本内容不变。受控提供方无调用。
- 本树 FastAPI `JSONResponse(app.openapi()).body` 生成契约，`pnpm --dir front run openapi:gen` 再生客户端，仅保留契约差异，合并冲突后同法再生。首次类型检查发现两个编辑组件的图片角度类型不一致，共用 ResourcePicture 后 `pnpm --dir front run typecheck` 通过。Python 3.12.7 在 backend 运行 `python -m pytest -q tests/test_image_source_assets_api.py tests/test_project_resource_ownership_api.py --basetemp=/private/tmp/s05a30-pytest-final`，39 通过、1 跳过。`uv run pylint app` 评分 10.00，仍报告基线未改文件 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。Vite 保留 CSS 嵌套与动态导入警告。全量同版验收留 41。
- 最终用例启用 CHAPTER_IDENTITY_TEST，角色 3791c198-273f-4f53-a08c-633f680f33ce 在预览后切为项目只读，页面提交返回 403，副本名保留。改由有项目操作权的普通成员提交同清单仍为 403。恢复管理员后再次完整跑通三项 409、两项 403、中断 503 与四次成功应答，库演员为 7b5339c8cdf84dc2a9edb1a63cb6b0f9。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 30.1～30.4 复核，3 项已验证、1 项失败。30.2 保留失败，首次入库仍可省略档案照核对清单。
