# 14: 改稿重定位与含义复核

**What to build:** 移动文字时仅迁移可靠出处，断句、语序或上下文变化另核对含义，人工决定保留原摘录。（S06b 用户故事 52、53、60、61、62、63）

**Blocked by:** 10

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。难以穷举的定位和范围另用合成原文调用实际业务契约做无模型补验。在实际正文上移动、删改并重开已有引用，分别核对位置与含义。

- [x] 调整字体、布局和视觉折行不触发改稿。可唯一对应且语境未变的文字平移后引用仍能定位，保留仍然成立的决定。
- [x] 加入引号、实际换行、重新断句或调换叙事顺序后，分别展示仍可定位的原句与含义待核对项。移动段落须考虑前后文和关联，不能只按旧序号匹配。
- [x] 删除唯一出处或插入重复文字后，失去有效依据的自动判断退出相应范围，人工决定保留原摘录和疑问，可重选或明确放弃。
- [x] 大幅修改时保留资料并提示复核，不按字面断定剧情变化。其他可靠引用仍有效，允许先保存，编辑或重定位均不调用模型。

## Comments

- 从 a162a5bc6 起步，复用 10 的 `locate_selections`。先在 Chrome 复现加引号仍显示「已确认」，再用业务契约复现改断句、换行、重复、上下文和关联顺序漏报。位置与含义分别核对，相邻语句检查最多各取 256 个 Unicode 字符，显式关联另核对依据先后。场次同步只使用位置，并保留原有空白映射，不代替场次影响核对。
- 根目录 Node 24 执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterSourceRevision.browser.mjs`。真实 Chrome、16114/17114、隔离 SQLite 和合成稿。从项目章节列表添加两处解释，改变字号与宽度、在开头插段、保存重开。加引号、实际换行、重断句、改前文仍能选回原句，提示含义待核对，改回后恢复。交换段落提示复核，重复文本待定位，重写删除后保存并重开仍有旧摘录；另处解释有效。重选及移除后比对 PATCH 回执和正式回读。页面 POST 为零。
- backend 独立环境执行 `.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/agent_validation/test_{source_locations,source_revision,source_units,story_coverage}.py tests/test_chapter_history_api.py tests/test_chapter_one_shot_tasks.py -k 'not test_chapter_one_shot_tasks or preview_moved or revision_keeps or reveal_moves'`，50 项通过。曾过度标记独立事件、姓名及场次范围，修正后复验通过。自动判断与关联依据在契约和隔离接口补验，未调用真实模型或媒体服务。
- 最新集成 4b4ca66ac 上复验发现重选提示挡住编辑按钮，提示移至下方后原鼠标旅程通过。前端 pnpm 9 类型检查通过，后端 uv run pylint app 10/10。
