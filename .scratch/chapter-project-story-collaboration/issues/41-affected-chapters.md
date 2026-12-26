# 41: 旧章影响清单

**What to build:** 列明实际采用过旧资料的章节及原判断，另列可能相关项，不追改旧稿。（S04b 用户故事 58、74、75、96）

**Blocked by:** 31

**Status:** ready-for-agent

**验收边界**　从章节「故事理解」与项目「创作 → 故事资料」走真实浏览器、公开 API、隔离后端和 MySQL，交叉重读。对照规格路径 G、I。

- [x] 新证据或人工决定变化后，列出实际采用过旧资料的章节、身份或故事角色、原判断、当前依据和待核对问题。
- [x] 把仅可能相关的章节单列，同名或同一身份出现不等于必须重做。能局部核对时不要求重跑整章。
- [x] 从影响项返回对应章内原处，查看、关闭或稍后重开均不自动改写旧章或启动新任务。
- [x] 核实固定依据仍可用的既有剧本与方案不被追改，后续更新须主动选择。未接入的下游单列待联验。

## Comments

- 从 efcff6b07 运行项目身份推荐流程，出现辨识依据改变后找不到旧章影响入口。da470f919 增加按需只读清单。按当前权限和最新正式章史确认的身份依据或角色决定核对，未确认同名和未采用变化项的同身份单列。工具检索记录本身不能证明采用。不根据任意自由文本推断实际引用。位置按原文版本及字符范围校验，不自动重跑、改稿或修改项目。
- 合入 21、26 后在 ec745ba0a，用 Node 24、Chrome、独占端口 35841 和 38841、独立 TMPDIR、CANVAS_BROWSER_DATABASE_URL、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=120000。运行 node front/tests/chapterRecommendations.browser.mjs --impact，MySQL jellyfish_check_s04b41_ec3f761e69。真实 Worker 和本地受控提供方生成同名两章。正式关联的林渡原判断工程师、现为校长，未采用的同名章另列，李辉不受影响。从故事理解打开、关闭，再从故事资料打开内容一致。返回章内选中林渡原句，公开重读整章相同，无写入或任务启动。恢复原依据后不再列出。
- node front/tests/chapterProjectLink.browser.mjs --impact，MySQL jellyfish_check_s04b41_691f3c069d。青年角色依据修订后仅晚班的初遇阶段需核对，早班只对应同一身份，另一项目无结果。旧章角色关联未改写。运行结束均回收独立测试库。
- 关联边界与差异 pytest 7 项通过，合入前全量 Pylint 10，合入后修改模块 10。前端 typecheck 通过，lint:check 存量 14 项无新增。单查两个浏览器脚本有两项 no-inner-declarations 和两项 no-console，与 efcff6b07 比对相同。重建合入后 OpenAPI，相比 dcb7ada4c 仅新增 project-impacts 和两项返回模型。
- 追加固定依据对照，独立 MySQL jellyfish_check_s04b41_d86688f808 重跑角色路径通过。角色修订前创建章节画布，核对影响后重开该画布，固定文档完全相同。未接入的 S07 已采用结构化剧本与拍摄方案仍待联验，画布结果不能代替这两项。
