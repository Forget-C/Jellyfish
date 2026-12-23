# 27: 注解链与不确定性

**What to build:** 沿多处原句追踪支持和反证，保留中间未决及两端已有身份时的失效关联。（S06c 用户故事 58、60、61、62、71、72、73）

**Blocked by:** 09, 23

**Status:** ready-for-agent

**验收边界**　从 S06b 的项目章节入口走真实浏览器、公开接口和隔离后端与数据库。智能操作使用合成原稿、实际 Worker 与本地受控提供方，核对实际请求及结果。复用 S02a 开发验证入口，用合成材料按实际业务契约做无模型 V1 补验。从具体动作沿已定位的注解查证多层依赖，不要求完整事件能力。

- [x] 从「他撑地的手一滑」沿前句注解回到工程师，能逐处查看支持原句、相关反证、适用条件和简短理由。
- [x] 只将中间一环改为多候选或失去出处，末端不能借原结论反过来证明中间指向。两侧均已有身份时断点及原因仍可单独查看。
- [x] 移除同源转述不影响可靠原始支持。撤下一组必要依据时检查另一独立完整组，只暂停失去充分依据的关联。
- [x] 同一位置的其他判断与独立注解保留。回看原文、恢复上下文和重新核对时，能追到最初的来源及当前未决范围。

## Comments

- 起点 7341626ac，依赖 09、23 已核验，同步 6c7310c7f。V1 首次提交带独立组的末端注解被丢弃，旧未决出处被用作确定支持，重复位置能冒充另一组，改稿后同位置旁支误停。现按组核对精确引文，撤下失效组保留出处，沿必要注解传递未决，仅暂停受影响判断。反证不作正向支持，未解决的冲突保留倾向。内部 Worker 引文扩展，章节理解沿用原字典，无公开 DTO 变化。
- 真实 Chrome 首次找不到「追溯注解」。Node 18 不满足 Playwright，改用本机 Node 22。清空环境、无 .env，使用本票虚拟环境、隔离 SQLite、实际 Worker 和本地受控提供方。15127/18127 下运行 `node front/tests/chapterReferenceChain.browser.mjs`，分别传 CHAIN_CERTAIN=1 和不传，两个流程通过。已有内容新建、全文初判和逐处指代各调用一次，从「他撑地的手一滑」逐处追到工程师。仅切换前句判断及其依据，末端变为有倾向，能够单独查看两人、反证、条件、原句和理由。原文选区、返回、创建保存、公开回读和编辑重开均核验。
- 后端历史 API 首次误用 --noconftest 缺少异步执行钩子，改为 `.venv/bin/python -m pytest -q tests/test_chapter_history_api.py` 后隔离 SQLite 27 项通过。TypeScript 初次报数组 at 超出目标版本，Pylint 初次报返回分支过多，修正后 `pnpm --dir front run typecheck` 和 `uv run --no-sync pylint app` 通过。保留既有 Vite CSS、动态导入与兼容性警告。
- 同源转述依赖明确来源，独立组依赖已标注的支持关系。未判断自然语言语义，未用真实模型、真实账号、MySQL 并发或 40 布局。未测试完整事件能力。恢复上下文按阅读器返回与章节重开验证，未把已失效的旧结论自动恢复为确定。
- `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_reference*.py tests/agent_validation/test_chapter_evidence.py` 53 项通过。另用 09 的 review_chapter_evidence 核对移除同源转述保留原始支持，1 项通过。V2 核验提供方实收、任务采用及公开重读，单独反证不能支持确定判断。V1 核验独立组、同源重复、旧未决依赖、改稿同位置保留。同步 c0822a0f7 后以项目默认钩子执行 `.venv/bin/python -m pytest -q tests/agent_validation/test_reference_chain.py tests/test_chapter_history_api.py` 33 项通过，TypeScript 复验通过。
