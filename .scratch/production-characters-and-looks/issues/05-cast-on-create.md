# 05: 建档时选角

**What to build:** 创建角色时可明确指定演员，取消或失败不留下错误选角。（S05a 用户故事 4、5、9、10、11、16、74）

**Blocked by:** 01, 03

**Status:** ready-for-agent

**验收边界**　从项目资源或资产库的实际入口走真实浏览器、公开接口、隔离后端、MySQL 及文件存储。用合成资料，核对操作前后的公开读取结果。从新建抽屉及角色重开分别核对。对照规格样本 A、B。

- [x] 从项目角色新建入口分别完成「只建档」和「同时指定演员」。前者保持未选角，后者在首次成功重读时能核对指定的本项目演员与新角色。
- [x] 指定前可改选或清空，关闭并放弃后不遗留角色或选角。对照同一演员出演多个角色，各自的制作要求保持独立。
- [x] 提交前演员已失效、项目不符或同名角色冲突时，指出失败项并保留可修正输入。不得把部分成功误报为已完成选角，也不得改变已有同名角色。
- [x] 修正后核对本次创建只产生预期的一份角色，重复提交不会改写已保存角色的后续选择。

## Comments

第 05 票，分支 s05a-t05，基线 3ba7c00f6。沿用 01 测试变量，Node 24.22.1 执行 `front/tests/createCast.mysql.mjs`，每轮新建独立 MySQL 8.0.39 空库、隔离存储与 Worker，Chrome、前端和 API 使用独立运行目录与 15105、18105，数据库端口 33105。

- 首次 POST 返回 422，CharacterCreate 未声明 default_actor_id。加入本项目演员锁定核验后成功，跨项目、库演员与空字符串拒绝且无新增。首次重试错误返回同名冲突 409，复用角色 source_request_hash 后，换角再重试原请求返回当前人选，改参返回 409。并发交错及回执丢失留待 35。
- 浏览器首次找不到新建选角入口。复用详情选角弹窗后，只选角不填名称再放弃无新增，改选和清空后只建档重读为空，建档选吴凡后重开可见长发，原有角色同演员、独立短发设定保持。
- 当前工作树 FastAPI TestClient 读取 /openapi.json 并运行 pnpm --dir front run openapi:gen，排除纯尾行差异。无需迁移。前端 typecheck 通过。后端 project_cover_api、project_resource_ownership_api、project_resource_pagination_api、asset_access_api、image_source_assets_api 合计 54 通过、1 跳过。uv run --no-sync pylint app 在未改文件 app/schemas/studio/projects.py:244 报 E1101、app/services/chapters/tasks.py:431 报 R0916。
- 末轮失效演员拒绝 422，同名冲突拒绝 409，分别保留可修改输入，改正后新角色仅一份。林海 f79b44a1-911f-4748-914e-36aa3c43c422 未选角，林星 9ec5f656-51be-432d-b51f-0233c01a71c2 选吴凡 25123427-35d5-46b0-bef1-0f7561c5af9d。浏览器四次写请求全为建档，无生成。四项局部通过，待 41 同版验收。

业务版本 `271173cc8d`，验收脚本 `3b80069a6`。按[逐项矩阵](../evidence/matrix.tsv) 05.1～05.4 复核，4 项已验证。
