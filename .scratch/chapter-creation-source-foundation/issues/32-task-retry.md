# 32: 任务回执与重复请求

**What to build:** 回执不明先核实，区分同请求重放、技术重试和主动再生成，防止重复外发或重复计量。（S06b 用户故事 8、12、36、73、76、83）

**Blocked by:** 31

**Status:** ready-for-agent

**验收边界**　从项目章节入口使用真实浏览器、公开接口、隔离后端与数据库。智能操作经实际 Worker 和本地受控提供方，核对合成输入、实收、回执与业务回读。核对同一任务请求的重复提交、回执未知、技术重试及主动新一轮。

- [x] 同标识同输入的重复提交找回原受理及结果，提供方实收和用量不重复。同标识更改正文、目标、范围或意见被拒绝，不能偷换原请求。
- [x] 模拟已受理但响应丢失，保留请求和草稿。刷新、查询及恢复不重复外发，无法排除重复调用时先说明风险，不自动重发。
- [x] 允许的显式技术重试关联原任务，沿用原依据、建议及授权。输入已变时不能将重试直接应用到新稿。
- [x] 主动再次生成可沿用、改写或清空本次建议，以新输入另行受理。逐次对照实际任务、提供方请求和回执，不串用别章、别稿或上一轮结果。

## Comments

- 从 b2390323a 建独立工作树，uv sync --frozen --offline，前端依赖独立副本。快进 db5978c22 后运行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/chapterTaskReceipts.browser.mjs`。独立 Chrome、16132/17132、SQLite、实际 Worker 和本地受控文本提供方。先复现同标识换新建稿返回 201、丢回执缺风险提示、无原输入重试入口。调试时生成客户端导致 Vite 重载，一次遗留端口占用，已核对进程并结束。加载图标影响按钮定位，补显式可访问名称。最终 chapter-receipts-YTknLd 完整跑通，进程正常退出。
- 合成「夜归」在后端已受理后中断响应，刷新并按原稿号重开。风险提示、正文及待核实请求保留，主动核实返回 5416d261268443b284e5e0fed8bca4e6、reused、原候选与一次用量，实收一次。同标识改正文、建议或稿号均 409。检查后生成修复 1c5c0844187342fb831afbe12885d43d，原请求找回同任务，换修复选段或处理意见均 409。
- 失败 5ece7776d7bf4ea1a28541585c5e95df 后改正文与建议，明确按原输入重试 d1ce2bc012bd4cedaac9b2fbe1100c7e，公开结果关联原任务、实收原稿及「保留悬念」，重放仍是该任务。换输入、换稿、重试成功任务、去掉重试关联均拒绝。新稿手写结尾保留，旧依据候选不能局部或整篇套用。沿用「切换视角」、改为「改用对白」、清空分别受理 f03d8b07ef9f47a1b198587a71ad06c9、67c47033c653415282558ddc0b843add、d73c923cda0642be8952a0e0a7c43666。逐轮核对提供方输入、任务结果和请求次数，六次创意、一次检查及一次修复合计实收八次，未创建章节。技术重试验证限于新建稿创意生成，未模拟真实费用或跨设备并发。
- 本树 FastAPI TestClient 无生命周期读取 /openapi.json，再运行 pnpm --dir front run openapi:gen，核对仅 IdeaRequest 变化，清除无关生成空行。pnpm --dir front run typecheck 通过。backend 下 uv run --frozen pytest -q tests/test_chapter_one_shot_tasks.py tests/agent_validation/test_selection_scope.py 共 88 通过、2 项隔离 MySQL 跳过。uv run --frozen pylint app 10.00/10，git diff --check 通过。
