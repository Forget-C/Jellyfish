# 16: 选段与全章解释

**What to build:** 新建和编辑时直接增删改解释，精确指向原句或全章，单改解释不移动原文引用。（S06b 用户故事 19、25、26、29、30、52）

**Blocked by:** 01, 10

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。难以穷举的定位和范围另用合成原文调用实际业务契约做无模型补验。用同一段重复对白分别验证两种新建方式与已有章节。

- [x] 没有任何检查报告也可对整章或具体选段添加、查看、编辑和删除解释。能辨认解释文字、所指内容、依据及确认情况。
- [x] 选中第二次出现的对白添加解释，保存重开后仍指向同一处，复制时原句不含解释或界面标记。
- [x] 可解释称呼、叙事视点与有意留白。补写剧情应改正文，补充路线、站位、遮挡和机位的拍摄安排不作为原文证据。
- [x] 仅改解释时正文和已有选区位置不变，只影响实际使用该解释的判断。删除解释不删除原句或其他解释。

## Comments

- 基线 71d1c6974，快进合入 e861ee2fc。Chrome 先复现解释填写时缺少补写剧情与拍摄安排的边界提示。补上提示后，根目录 Node 24 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterDirectExplanations.browser.mjs` 通过。独立 16116/17116 和 SQLite，项目章节入口两种新建及已有章节使用相同合成稿，无需检查报告。全章和选段均新增、查看、修改、移除。两次「姐，等我。」前含表情和换行，重开仍为第 2 处，复制仅含原句。正式回读与保存回执比对通过。
- 无模型候选先复现无法声明解释依据。内部指代契约校验实际输入的解释 ID，修改或删除全章解释只复核引用它的指代及相关判断，空清单的另一处不受影响，拒绝未知 ID。旧结果缺清单时仍按覆盖范围保守核对。拍摄安排在填写时明确提示留给分镜设计，未按关键词自动裁决原意，未调用真实模型或媒体服务。
- backend 独立环境 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_{references,dependencies,source_revision}.py tests/test_chapter_history_api.py tests/test_chapter_explanations_api.py -k 'not test_chapter_explanations_api or concurrent or legacy'` 通过 53 项。另 4 项依赖 client fixture，以 `.venv/bin/python -m pytest -q tests/test_chapter_explanations_api.py -k 'not concurrent and not legacy'` 补跑通过。前端 pnpm 9 typecheck 通过。
- backend 执行 `uv run pylint app` 得分 10/10。
