# 25: 指定图片局部修改

**What to build:** 单图修改回到原套原视角，新增结果不替换原图与默认。（S05a 用户故事 52、57、59）

**Blocked by:** 22

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。涉及生成时使用实际 Worker 和本地受控图片提供方，对照实收、任务回执和图片重读。对照规格样本 F。

- [x] 从非主图的明确套内成员发起局部修改，提供修改要求。核对受控提供方仅收到所选源图作为图片依据，来源、角度与本次目标可复查。
- [x] 新结果成为原角色、原套、原视角下的新成员。重新打开可以对照原图与新图，原主图、视角默认、原图文件和其他已有引用均保持不变。
- [x] 取消不外发，源图不可用时说明原因且不自动套用主图。生成失败不会覆盖或清空原图，重试仍对准原来选中的成员。
- [x] 对照原有档案照的局部修改入口，两个范围的结果不能因同一视角或同一文件而串用。

## Comments

- 从 7fbfcc9e1 开始，602582ebc 增加套内图片局部修改、预览及私有任务记录，432dcf372 同步第 24 票并让失败重试沿用原成员。沿用第 22 票生成与发布流程，原图在任务进行中不可移出套别。重试重新填写修改要求。无迁移，backend/.venv/bin/alembic heads 唯一头 cf3748a06216。
- front/tests/lookEdit.mysql.mjs 初次真实浏览器等待非主图“局部修改”超时。增加入口后一次隔离后端启动超时，改用 CANVAS_BROWSER_MYSQL_STARTUP_MS=180000。成功任务 f727c86231eb41bfb67fef40b2153b1d 的预览与提供方提示词一致，仅一张侧面原图，字节与所选合成图片一致，新增结果 629a5aca-48d0-4995-9d7c-45e2d1fa2039，原成员及选择未变。
- 扩展验证时有一轮合并同步期间等待任务回执超时，改为按套别与任务路径匹配，合并完成后复验。受控等待中移除局改源成员首次返回 200，补充具体成员保护后返回 409。档案照复验曾等待已隐藏的定妆照“生成成功”超时，改为核对可见档案照新增缩略图。
- 本树 FastAPI TestClient 读取 /openapi.json，pnpm --dir front run openapi:gen，去除生成的无关末尾空行。pnpm --dir front run typecheck、git diff --check 通过。Python 3.12.7，backend 下 .venv/bin/python -m pytest -q tests/test_asset_task_access.py tests/test_task_worker_access.py tests/test_structured_asset_prompts.py 使用独立 basetemp，初次 26 通过，14 个 Worker 本地 HTTP 监听被沙箱拒绝。授权重跑 tests/test_task_worker_access.py 全部 18 通过。
- 末轮 Node 25.9.0，15125/18125/33125，隔离 MySQL 8.0.39 每轮新建 jellyfish_check_s05a25_ 空库，独占存储与真实 Worker。node front/tests/lookEdit.mysql.mjs 通过。取消、预览和原图不可用均未外发，故障后从“重试此角度”继续，错角度、错成员、缺成员或空参考均 422。套 0e06d5df-433d-4b8c-93aa-3b954258e487，LEFT 非默认成员 52af1d2b-6564-46db-84f8-4abce698ac3c，源文件 5a4b03ac57a95cfda23687fcbf55f7d7，任务 74d7bf655c0e4a819e45f6c1800819de published，新成员 f1daf1b7-0190-4c1d-a6f1-9b9218a4e33e，文件 f865e9f3cf5559e3aebe09060d1237d2。提供方实收三次，分别为局改受控失败、原图重试、同文件同角度档案照局改，逐次仅一张相同源图。重开后源图与结果可见，原图字节、默认选择及同文件档案引用保持，档案照另增一张，套内记录不变。
- .venv/bin/python -m pylint app 仍报既有 schemas/studio/projects.py:244 E1101 和 services/chapters/tasks.py:431 R0916。本票不代替第 41 票同版全量、全布局联验，迟到交付复核由第 26 票覆盖。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 25.1～25.4 复核，4 项已验证。
