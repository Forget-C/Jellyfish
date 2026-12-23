# 23: 逐处指代与省略主语

**What to build:** 用有效身份解释同句两个代词和省略主体的动作，原句可查、来源与确定程度分开。（S06c 用户故事 10、27、51、52、58、59、60、64）

**Blocked by:** 04, 10

**Status:** ready-for-agent

**验收边界**　从 S06b 的项目章节入口走真实浏览器、公开接口和隔离后端与数据库。沿用 S02a 入口和 S02b 的公开任务、隔离库、实际 Worker、Deep Agents、Skill、工具与本地受控提供方做 V2，核对实收、反馈、回执及业务回读。先给定经核对的有效身份，随后使用实际全文初判结果复核相同指代。

- [x] 在「他看着他，扶住桌子」中分别定位两次代词和省略主体的动作。交换两种有据解释，核对每一处所指独立变化，不按段落统一指派。
- [x] 指代只用相关单元、相邻语境、候选、有效解释、已有可靠注解和必要反证。可引用已有参与者，不为确定所指提前生成完整事件。
- [x] 明确且无冲突或语境充分支持唯一所指时自动生效，区分原文明示、推断和人工确认。仅有倾向不能强定，自动判断不自动写成解释。
- [x] 只标注影响理解、剧情或后续表达的指代。展开与关闭注解、复制和保存均保留原句，正常指代不报作文字错误。

## Comments

- 从 91d3872d7 实施，核对 04 定位和 10 全文初判，先后同步 16 和 19（8f0de5608）。公开请求起初 422。增加独立 references 范围，沿用章节任务、已有阅读器、身份初判的 Deep Agents 执行与原文查证。不开项目及事件工具，未授予身份修正权限。正式保存空分类时原有逻辑会撤回本次指代，复现后收窄至确有自动分类被撤回的情形。
- 无 .env，清空环境，在 backend 执行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_reference_reading.py`。隔离 SQLite、实际 Worker、回环受控提供方。先用给定人工身份，再从无身份执行全文初判。核对 search_source 原句反馈、实际请求、任务采用及业务重读。三处起点 8、11、13，交换解释后分别为周宁／林渡／林渡、林渡／周宁／周宁。人工指定位置保持原状，模型倾向和无旁证推断不提升为确定。局部授权初测缺少已有参与者，补传有效参与者姓名、作用与出处后复验，范围外文字、完整事件未发送，已有事件未改。
- 真实 Chrome 运行 `node front/tests/chapterReferenceReading.browser.mjs`（15123、18123，隔离后端与 SQLite）。项目内已有内容新建、全文初判、逐处指代、注解展开与关闭、原文选区复制文本、创建、公开重读与编辑重开通过。原文未改，未新增补充解释。复制按浏览器选区文本核对，未读取系统剪贴板。受控提供方决定语义输出，重要性与语义质量未使用真实模型衡量。默认全章授权按全部可读单元核对，局部范围由公开接口 spans 提供。未测真实账号、MySQL 并发及 40 布局。
- 章节历史与任务 `tests/test_chapter_one_shot_tasks.py tests/test_chapter_history_api.py` 在同步 16 后通过 115 项，跳过 2 条独立 MySQL。隔离导出 OpenAPI 并运行 openapi:gen，更新两份范围 DTO，同步 19 后比对 app.openapi() 一致。pnpm --dir front run typecheck 通过。
- 同步 19 后上述 4 条 V2 与 tests/agent_validation/test_identity_corrections.py::test_identity_rounds 共 7 通过。浏览器复验通过。Pylint 初次报告 Pydantic 字段 E1101，改为重建 prior 后 uv run --no-sync pylint app 通过（10.00/10）。
