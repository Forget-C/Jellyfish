# 09: 角色与造型引用

**What to build:** 按场次、专业、参与者及造型取必要详情，缺页或受限时说明实际读到的范围。（S11 用户故事 11、19、34）

**Blocked by:** 01

**Status:** ready-for-agent

**规格对照**　B-03

**验收边界**　真实浏览器经公开 API、隔离 MySQL 和文件存储，沿用实际助手、Skill 及工具，异步工作走实际 Worker。按实际入口、提供方实收和业务重读定位首个偏差。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 用 @ 引用专业、角色、造型和具体场次，核对同人不同参与位置、动作范围、演员、定妆套与实际选图。
- [x] 先读摘要再按需读取详情，区分未读分页、已读正文、已过期与失权，关键依据未取全不虚构原值。
- [x] 逐项核实受控端收到的必要材料和未收到的材料，隐藏来源不出现在回复、提示或预览中。

## Comments

在 `6b90a35c5` 的隔离工作树复用场次选角样本和方案助手。最初浏览器能选定演员与套内图，但找不到「@专业与场次」。加上入口后，详情把同一造型的 UUID 与字符串判成不同编号，实收停在摘要。统一编号比较后，又复现制作项目失权时重送旧请求仍返回原详情。已在历史读取和重送时复核项目读权，每次模型传输及回复保存前复核章节、项目、修订和所选位置。

复建时仅在本机回环端口启动专属 `mysql:8.0.39`，创建空库 `jellyfish_check_s05b_t29s11i09_<唯一后缀>`。将 `CANVAS_BROWSER_DATABASE_URL` 指向该库，`CANVAS_TEST_PYTHON` 指向后端解释器，`JELLYFISH_BROWSER_OUTPUT` 指向新临时目录，设置 `CANVAS_BROWSER_MYSQL_STARTUP_MS=90000`。确认 39609、39709 空闲后，在根目录运行 `node front/tests/sceneCharacter.mysql.mjs --assistant-references`。测试在临时存储创建合成色块，用真实浏览器、公开接口及 Worker 完成章节准备和方案选角，讨论沿用方案助手、Deep Agents 和 `shot-staging`，由本地受控提供方按请求核对实收。无真实外发。

`99909954d` 实测摄影选中护士 p1 递水，翻页保留选择。摘要不含动作、演员或造型正文。明确读取详情后，两次模型请求均有递水、蓝色工装、方案演员江涛、图中演员林雨及所选成员编号。切换美术并选同人离开时，未复发上一动作或旧答复。旧修订和跨场参与者均返回 409，夹带文件字段返回 422。保留章节读取并撤销制作项目权限，原号和新号请求均返回 403，独立历史只剩摘要，受控端请求数不增。恢复权限后独立重读方案与讨论前相同。

合入 05、14 后在 `303f4c0c9` 复验上述浏览器命令通过。另选同一身份的 p2 和 p4，前者只实收 i1，后者为未决形象，详情 409、摘要只实收 p4 的位置编号与名称。共五轮十次本地实收，未选成员编号、原件编号、未选套名及其他演员未混入所选详情。核对浏览器对话、独立历史和受控提供方消息。方案及配对画布均经 `discussion_messages` 排除引用轮，保留手动重新引用入口。普通专业讨论继续遵循既有范围。

临时服务在 38109 加载本工作树 `app.main:app`，关闭 lifespan，取 `/openapi.json` 后执行 `pnpm --dir front run openapi:gen`，比对集成头仅变化 PlanDiscussion 与 PlanRoleReference。通过 `pnpm --dir front run typecheck`、`git diff --check` 和后端 `uv run pytest -q tests/directing/test_plan_replay.py tests/test_canvas_assistant_skills_api.py tests/test_delivery_cast_updates.py`（11 项）。沿用公共观测入口，专项核对以受控端实收与业务重读为准，Phoenix 待独立验收。未验证真实提供方质量、图片视觉理解或请求传输途中撤权；引用只读文字和选图标识。既有 Vite 样式与动态导入警告、方案回读 look_id 序列化警告未改。

追加 `node front/tests/planAssistant.mysql.mjs --partial` 在另一空临时库通过，核对普通配对对话仍延续。后端 `uv run pylint app` 退出 0，10.00/10，沙箱未允许写入用户目录的 Pylint 统计缓存。专属容器已停止并移除，临时服务端口均已释放。
