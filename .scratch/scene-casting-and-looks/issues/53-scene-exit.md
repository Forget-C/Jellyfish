# 53: 来源场次实际退出

**What to build:** 先缩小范围再同步移除建套场次，从其他场次、方案及项目复验原造型仍可用。（S05b 用户故事 50、53、79、87、88、100）

**Blocked by:** 17, 46

**Status:** ready-for-agent

**验收边界**　真实浏览器和同一公开 API 配合隔离后端、MySQL 与文件存储。仅用合成资料，对照正式回执、独立重读和实际文件使用，常规操作零新增生成。

**规格对照**　G-04

- [x] 从实际拍摄准备建项目套别，在另一场和另一方案正式选用其可辨认的具体成员，保存使用位置与原件依据。
- [x] 先缩小拍摄范围，证明暂不拍摄与实际退出的差别。随后通过合格正式剧本的交付前同步实际移除创建场次。
- [x] 在项目角色、保留场次和另一方案分别重开并再次选用原图，套别、有效成员、文件和其他正式选择保持可用。
- [x] 单列原 S05a US80 的场次证据及未进入范围。仅隐藏、退出浏览或过滤列表不能作为真实移除通过。

## Comments

### G-04 与原 S05a US80 的来源场次

从 4eac664d6 建树。运行 `node front/tests/sceneCharacter.mysql.mjs --exit-look`，沿用 17 的 Chrome 建套和上传流程、真实 Worker、受控身份分析与独立文件目录。每轮设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、独立 JELLYFISH_BROWSER_OUTPUT 和 CANVAS_BROWSER_DATABASE_URL（回环 MySQL 9.0 临时空库 jellyfish_check_s05b_t53_*）。证据在 `/private/tmp/jellyfish-s05b-evidence/53`，各轮归档见 archive.txt。

- run_DRGD3B 临时实收记录缩进有误，后端未启动。run_WD8L98 三处选用通过，缩小范围后误等移出对话框。此样本无分镜、关联设计和任务，界面直接保存。改为核对保存回执与独立重读。run_raSVDm 全流程通过。
- run_kqR2t8 在 4d5e54932 复验通过。章节 a02e1c25 的方案 b1f9c38d 从 s1/p1/i1 为护士 540769eb 保存夜班套 0550c02e。成员 7efe76a1、合成 PNG 文件 f142ce71 同时用于本方案 s2/p5/i3 和留档方案 8194d254 的 s1/p1/i1。缩小拍摄范围后仅拍 s2，剧本仍有两场，原件仍有三处正式引用。
- 正式剧本只保留 s2。重开原方案仍有两场，预览并确认整套同步后，方案剧本只剩 s2，制作对象无 s1 出镜，文件正式使用从三处变为两处。留档方案未同步，完整读回不变。项目角色重开原图解码成功，保留场次与留档方案分别重选同一成员并更改用途。四次下载原件均与上传内容逐字节相同。见 reduced、preview、after-exit、retained、alternate 和 project 截图及 browser.jsonl.gz、receipts.jsonl.gz。backend.log.gz 实收仅建稿身份分析一次，建套至重开无新增分析、导演或媒体调用。
- 同步 2b3b2745c 的动态选图入口后核对分支差异，未重跑浏览器。相关测试 ESLint 无错误，保留 5 个 console 警告。临时插桩已移除。本票只补 US80 来源场次证据，跨章节和放弃来源草稿另验，未进入画布退出、历史释放或真实模型质量验证，原 S05a 结论不变。
