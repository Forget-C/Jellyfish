# 联合审查修复与定向复验

审查范围为 `f896864c2..2170143a9`。保留[规格原报告](review-spec.md)和[规范原报告](review-standards.md)，均已与原件逐字节核对。独立修复树从 `2170143a9` 建立。以下为开发过程中各次定向复验，不能相加作为最终集成同版验收。全部使用合成原文、本地受控提供方和隔离库。未调整请求预算。

## 规格逐项处理

| 原编号 | 初验与处理 | 复验证据 |
| --- | --- | --- |
| 1 | 草稿先生成再核对事实时公开回执缺 outline。接续前次大纲，按实际合入事实重查独立引用 | test_draft_outline 先报 KeyError，修复后通过。核对原文、伪造引用被拒、创建及历史重读 |
| 2 | 同时手改和前插空行原报 409。在原始坐标核对并应用编辑后迁移 | test_outline_employment_end 通过。手工标记保留，任职引用移动至 1，后续换人、删除离职证据仍能失效 |
| 3 | 剔除争议原因的「发生停机。」原先正式摘要为空。只允许完整事实中省去未使用的因果，保留因果仍须在场 | test_outline_excludes_disputed_cause_but_keeps_result 通过。旧章保存、重读与检索一致。创建与更新共用摘要投影，建章路径另由第 1 项覆盖 |
| 4 | 按完整事实和类型唯一对应同类条目，单一明确补写目标可以换依据。拆并或多义时交付完整新旧稿，不做位置配对 | test_manual_outline_reorder_and_merge 换序后灯、门建议各回原项。chapterOutlineUpdate.browser.mjs --merged 完整预览两版、编辑合并线索、应用、保存及重读通过，只新增一次外发 |
| 5 | 手改后的有效稿原先无 proposal。主动更新保留人工原稿，提供对照候选 | 同上，初验缺 proposal，复验旧稿保留且两条新建议可用 |
| 6 | 公开回执原缺 coverage。目标句单独报告实读，合入后调用双层核对，结合原文、有效事实、核验批次及独立归属读证。对象专项不推算整章进度 | test_outline 核对无新增、已读分别记账。test_read_sentence_can_still_lack_a_fact 初验拒绝阅读记录，修复后错误坐标和非法状态仍被拒，已读第二句仍缺事实，目标未完成。chapterPartialAdoption.browser.mjs 展开进度、重查未改变已采用事实通过 |
| 7 | 发起前无本次实际额度回执，明确提示当前无法取得，分开显示资料数 | chapterOutlineUpdate.browser.mjs --merged 在生成前核验提示通过 |
| 8 | 原[同版记录](runs.md)两处失败提示被通用异常覆盖。优先保留领域异常 | chapterOutlineViews.browser.mjs 与 chapterOutlineFidelity.browser.mjs 全程结束，认知及共同条件提示断言通过。Views 早期重试在最后场景进入页面超时，重新完整执行通过。故事 29 的三请求自主补端、真实语义与全部关键样本仍缺通过证据。[第 51 票](../issues/51-acceptance.md)第三项继续未勾选，后续同版复验另记 |

## 规范逐项处理

1. chapterPartialAdoption.browser.mjs 初测逐项核对入口超时。批量操作可在总览和单项间切换，交接两端同卡。复验两项进度、前后移动、回总览、批量应用及保存通过。
2. chapterOutlineUpdate.browser.mjs 键盘应用初测失焦。稳定父组件保留核对入口和编辑入口，优先返回核对按钮。建议用尽时回到编辑大纲的断言通过。一次开发中间版本 JSX 括号不完整，修复后类型检查通过。
3. 采纳三项设计建议。重复行动归组及交叉排除抽为纯函数，历史创建与更新共用正式摘要投影，移除只构造建议副本的转发函数。保留失去大纲时的清空逻辑。

## 执行与边界

- 主工作树 Python 环境，backend 下 uv run --no-sync pytest -q 执行 tests/agent_validation/test_outline.py、test_review_coverage.py、test_review_delivery.py，37 项通过。后续增加显式逐句阅读记录，单跑 test_read_sentence_can_still_lack_a_fact 与 test_fact_batches.py 中 test_fact_delivery 共 7 项通过。修改的 7 个 Python 生产模块定向 Pylint 通过。
- 复用集成树前端依赖，Node 18 启动 Playwright 失败，使用 24.22.1。初次浏览器验证与开发热更新重叠，正文核对进度接入后另跑 chapterPartialAdoption.browser.mjs 通过。保留 Vite CSS、动态导入、浏览器数据及 Node 弃用警告。TypeScript 无输出检查与 git diff --check 通过。
- ESLint 定向扫描有两错一警，均在 ChapterRawTextEditorDrawer.tsx 的既有行，git blame 对应 803976361a、36200e943b、0a9ef2c5ed，均为 f896864c2 祖先。全前端 lint-baseline 仍报编辑器及其他模块存量偏差，未重写基线。
- 临时场景清理前可用空间约 40 GiB，共用前端依赖 610 MiB。已清理本次 22 个浏览器场景目录、隔离库、Vite 缓存与专用 uv 缓存。无真实模型调用、生产数据库写入、实施集成回合或历史验收覆盖。
