# 10: 套内主图与视角默认图

**What to build:** 独立切换封面和角度默认图，预览及后续追加不抢占选择。（S05a 用户故事 24、25、34、35、36、84）

**Blocked by:** 09

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。核对每次操作后已生效的选择及预览状态。对照规格样本 C。

- [x] 同一套有两张正面和一张侧面时，把侧面设为主图，第二张正面设为正面默认图。重新进入后两项同时成立，切换其中一项不会连带改变另一项。
- [x] 放大第一张正面、切换预览或追加第三张正面，再核对实际保存选择。主图、视角默认与当前预览可区分，档案照和其他范围的默认值保持不变。
- [x] 未保存编辑按原有规则先处理，再提交选择。图已失效或更改失败时展示真实生效值并允许重试，不能显示尚未保存的成功状态。
- [x] 鼠标、键盘及触控均能识别目标视角和设置默认，无需靠悬停找到入口。重开后按实际角度和文件核对。

## Comments

第 10 票基于 e54f9b58a，合入 5f75a9a2d 后四项局部通过，未代替第 34 票并发与第 41 票同版验收。

- Node 24.22.1、Chrome、隔离 MySQL 8.0.39、独立媒体目录和真实 Worker，端口 15110、18110、33110。每次新建 jellyfish_check_s05a10_ 开头的空库，设置 CANVAS_TEST_PYTHON 和 CANVAS_BROWSER_DATABASE_URL 后在 front 执行 `node tests/lookDefaults.mysql.mjs`。初次 PUT 返回 404。实现后两个选择可分别更新，错误角色、跨套成员、未知成员均 404，未知选择 422。合并第 14 票时为避免与 actor 路径冲突，选择接口使用独立 selection 子路径。通过本树 FastAPI TestClient 读取 /openapi.json 后执行 `pnpm --dir front run openapi:gen`，还原无关末尾空行，比较契约仅新增一条路径。
- 浏览器最初等待主图入口超时。实现后修正同名按钮定位和主图标签的模糊匹配。项目角色 8a3321cd-46db-4cc6-997e-7920bce13a53 的工装 2fd7a300-e0ce-45e8-b3d5-0b0383bab44d 通过鼠标选侧面主图 76cc71da-e716-4484-826a-d0ce2fcd7a99、键盘选第二张正面默认 cbd0a5af-3960-4af8-b0cb-4e0a82f2a595。键盘放大与切图、追加第三张正面并重开后核对四份下载字节、角度及默认，独立晚宴和两张档案照读取不变。
- 另一客户端改选后，临时移开本轮合成媒体目录。触控选图失败返回 409，界面重读另一客户端的实际主图，恢复目录后触控重试成功。角色有未保存设定时按钮禁用，返回原输入保持。触控使用 Chrome hasTouch 模拟，未测实体设备或 40 种布局。未调用真实模型。
- 合并后换用本票端口复跑 `lookActor.mysql.mjs` 通过。`pnpm --dir front run typecheck` 通过。Python 3.12.7，backend 下 `uv run pytest -q tests/test_asset_access_api.py tests/test_image_source_assets_api.py tests/test_project_resource_ownership_api.py` 49 通过、1 跳过。`uv run pylint app` 退出 10，沿用已有 schemas/studio/projects.py:244 E1101 与 services/chapters/tasks.py:431 R0916。无新增迁移，`uv run alembic heads` 唯一头 b47ee36fa114。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 10.1～10.4 复核，4 项已验证。
