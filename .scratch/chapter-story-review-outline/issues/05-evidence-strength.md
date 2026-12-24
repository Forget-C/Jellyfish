# 05: 分散依据与同源引用

**What to build:** 分开核对位置、所指和支持力度，识别多处合读、独立支持和同源重复。（S06e 用户故事 31、32、33、34、36）

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**验收边界**　从 S02a 无模型 V1 入口复用 S06d 实际业务契约，以公开结果验证给定上游的专项行为。可使用已核实的合成输入，不能抵算章节真实联验。专题对照 T14、T16。

- [x] 用跨段原文分别给出单处直接支持、需合读的多处出处、另一组完整独立支持和实质反证。按单项结论指出必要材料和能独立成立的部分。
- [x] 逐项区分位置存在、所指对应和实际含义足以支持。相同句子出现多次不按顺序硬配，局部选段不拼接未授权间隔。
- [x] 追溯摘要、转述、重复分析和回传到原始出处。同源复述和循环引用不增加独立证据。区分暂时不可读与依据确已失效，越权内容不进入反馈。

## Comments

- 基线 `f896864c2`。S02a V1 的 `backend/tests/agent_validation/test_chapter_evidence.py` 经 `check_citations`、`review_chapter_evidence` 核对 T14 跨段合读、T16 信息不足时仅列弱线索及待核含义。给定合成原文和独立标注的所指、力度及反证，仅验证证据契约。未验证真实章节交接、模型判断、采用或自主补查。
- 初测同组出处拆开或合并引用被重复计证。首修导致旧例转述顺序变化，改为按每组实际位置在归组时去重，保留顺序。直接支持、合读组、反证和循环分别返回。
- 初测重复句歧义被合并为通用错误，受限位置仍回显，缺少已读范围对照。修后保留具体断点，遮蔽受限转述，区分失效与暂时查询失败。`new_evidence` 仅列同稿完整支持或反证组中此前未读的范围，不能证明模型收到材料。
- `backend/tests/agent_validation` 下 chapter_evidence、story_evidence、judgment_citations 和 reference_chain 的移除转述例共 22 项通过。扩展运行整份 reference_chain 时受控反证例因沙箱禁止绑定端口失败，获准后单例重跑通过。保留原失败，不计入 V1。
- 变更模块 Pylint 通过。使用主树虚拟环境运行 `uv run --no-sync pylint app` 仍报未改动的 `app/schemas/studio/projects.py:244` E1101、`app/services/chapters/tasks.py:431` R0916，全量检查未通过。
