# 54: 删章统一核对

**What to build:** 一并核对方案、配对双方、独立画布、事实依据和共享文件，不丢失其他章成果。（S09b 用户故事 113、114、115、116）

**Blocked by:** 53

**Status:** ready-for-agent

**验收边界**　仅用一次性合成项目、真实浏览器、公开 API、隔离数据库与文件存储。核对实际损失预览、取消、确认及独立重读。不得清理实际数据或永久释放原件。

**规格对照**　H-08

- [ ] 以含未交付方案、多个配对、独立章节画布及其他章复用资料的合成章节发起删除，统一预览正式记录、剧本、双方内容与任务。
- [ ] 核对图谱依据和共享文件影响，按既有规则区分仍有支持、仅失去本章依据及需复核的位置，不借交付重写故事事实。
- [ ] 取消或不能安全处理时不部分删除。明确确认后本章范围完整退出，无失去所属章节的方案或改挂到其他章的画布。
- [ ] 从其他章节和项目独立重读，保留其成果、合法文件使用及项目归属，不以删章执行实际文件清理。

## Comments

- 从 ab5052a5b 合入 b44b00412。首轮两个已交付方案均显示“尚未交付”，无补镜、独立试拍明细，同章解除位置误列为共享。整章与成对删除现共用画布内容、历史和占用检查，按回执核对配对。整章另列保存记录和剧本场数、任务、保留的共享文件，把画布修订和使用等纳入提交校验。现有图谱撤回、原件保留和章内清除规则不变。
- `bash /private/tmp/s09b54.sh front/tests/deliveryScope.browser.mjs --delete-chapter` 通过。jellyfish_check_s09b54_27029173af，章 9a66c655，20 场，未交付两套，来源 630afeef 修订 17 首交 f45c5e0d，副本 cce594e4 首交 2f093a64，独立试拍 9d73cc33。取消后画布和引用不变。试拍另存后旧确认 f67161be 返回 409，重新核对 a939e300 确认 200。独立会话读回章、历史、四方案与三画布均 404。其他章 e3f79b42 的 ada525ac 内容和修订未变，277e4493 只保留这一处画布使用、项目归属和相同下载字节。
- 样本实际 Worker，两任务含候选 df63ef7f，受控分析 1、专业 2、媒体 0。交付、复制与删除无新增任务或受控请求，删除后任务列表为空。未接真实模型、媒体制作，其他用量未知。未另造远端未知回执，未验永久清理。
- 另用 `bash /private/tmp/s09b54.sh front/tests/chapterGroups.browser.mjs --delete` 验图谱。修正新增日志变量后通过，jellyfish_check_s09b54_1bbe1dc080，章 4e7bba12，预览 2546764b。390×700 下取消、接管、离线与重试，独立会话重读老林保有他章独立支持，删去最后来源后待复核，小林明确转项目设定仍保留。各轮目录、容器与服务已清理。
- 隔离 FastAPI 导出仅 DeletionPreview 变化，pnpm --dir front run openapi:gen 后去除生成器多余末尾空行。pnpm --dir front run typecheck、两脚本 node --check、git diff --check、backend 下 uv run --frozen pylint app（10/10）、uv run --frozen pytest -q tests/test_chapter_one_shot_tasks.py -k 'same_chapter_id or delete or restore'（2 通过）。改动在章节与方案列表弹窗，未跑全量画布工作台套件。保留既有 Vite 与 Node 警告。
