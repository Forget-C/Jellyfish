# 26: 同一身份的多阶段指向

**What to build:** 同场两位林渡的动作和阶段分别定位，只知身份时不猜阶段。（S06c 用户故事 39、41、42、43、51、52、67）

**Blocked by:** 16, 23

**Status:** ready-for-agent

**验收边界**　从 S06b 的项目章节入口走真实浏览器、公开接口和隔离后端与数据库。智能操作使用合成原稿、实际 Worker 与本地受控提供方，核对实际请求及结果。复用专题 T25 同一身份不同阶段同时出现的场景，仅验证故事层对应。

- [x] 青年和老年林渡同场交谈，分别核对伸手者、回应者以及每一处角色和身份。两处使用同一身份仍各有原文位置和独立作用。
- [x] 只确定是林渡而没有阶段依据时，只保留身份，阶段明确标为未定。已有多阶段不能退回默认角色，也不为未知阶段增建身份。
- [x] 同名角色或共用形象、演员和图片不影响所指，阶段特征只在有依据的位置适用。不得因老年有手杖而让青年继承这项特征。
- [x] 改名并重开后核对各自角色和动作引用，保持原句及已确认范围。后续事件、剧本和制作中的参与者分别交接。

## Comments

- 基线 d13cced68，已核对 16、23 浏览器证据。实测指代提供方取不到阶段，无法展开注解。补传有效角色、按身份和出处核验 role_id 后建章报 409。修复角色快照核对，同步 40（323026f6a）后共用逐处候选校验，错引记录 unsupported_role，仅保留有效身份。同步 38（6aedd6322）后再现改名丢失确认，修复为归属、角色 ID、出处、范围、特征和依据均一致时沿用原确认。
- Node 24 清空环境运行 `node front/tests/chapterRoleReferences.browser.mjs`，Chrome 15126、隔离后端 18126、SQLite、实际 Worker 与本地受控提供方。已有内容新建走全文身份和逐处指代，实收两次，第二次收到初判角色。伸手、回应、转身起点 10、22、33 同一林渡，角色依次为青年、老年、未定，手杖仅在老年。建章后确认身份与青年，改名使两角色同名，保存重开后按过去和未来区分，同一原句及各动作引用不变，仅原选角色和身份已确认。
- 无 .env，清空环境，backend 执行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_reference_{submissions,reading,disclosure}.py` 34 通过（40 集成后启动，38 的确认另验）。`.venv/bin/python -m pytest --noconftest --asyncio-mode=auto -q tests/test_chapter_one_shot_tasks.py -k 'role_edits or confirm_only_selected or retain_unknown'` 3 通过。pnpm --dir front run typecheck 与 uv run --no-sync pylint app 10.00/10 通过。
- 按 T25 故事层范围核验，未关联实际图片或演员。事件、剧本和制作后续按各动作的 start/end、targets、role_id 和 evidence 分别取用，阶段未定不得按身份补默认。未做真实模型、下游联验、MySQL 并发或布局矩阵。
