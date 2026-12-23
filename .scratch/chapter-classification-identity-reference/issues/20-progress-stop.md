# 20: 停滞、人工冲突与提前结束

**What to build:** 没有新证据、改判循环、触限或遇人工决定时停止相关修正，保留可用部分和原因。（S06c 用户故事 35、74、75、76、84、90、103）

**Blocked by:** 19

**Status:** ready-for-agent

**验收边界**　沿用 S02a 入口和 S02b 的公开任务、隔离库、实际 Worker、Deep Agents、Skill、工具与本地受控提供方做 V2，核对实收、反馈、回执及业务回读。沿用 S02c 进展与结束规则，分别观察状态、问题变化和实际外发。

- [x] 新增有效依据、关键反证、排除候选、修复指向或核实拆并能说明哪项问题取得进展。仅重读、换词或改变信心不能算新进展。
- [x] 查证无新增、反复改判、影响不再传播或问题已解决时立即结束相关修正，不为凑满两轮继续请求。
- [x] 与人工决定冲突、需要创作者取舍、无权、依据过期、取消、回执未知或预算触限时按原因停止，保留已成立内容和实际未处理范围。
- [x] 对照已解决、仍独立、合法未决、需人工判断及执行未完成。只有业务可独立证明达标时才可省纯确认请求，任务结束不得直接当成语义正确。

## Comments

- 从 8f0de5608 建树，第 19 票已合入；同步到 0514afe5c，复用第 23 票抽出的受控查证入口。仅合成原文、无 .env 的独立工作树、隔离 SQLite、公开任务、实际 Worker、Deep Agents、身份 Skill 与回环提供方。清空环境仅传 PATH、HOME。默认三请求，另组收紧至一请求，分段输入上限仍为 13000。
- 首次 5 失败、1 通过。重报同源依据仍计作新增，已解决问题重复外发，同一出处反向改判，取舍标记不能识别。人工用例漏传 mentioned_only，补齐后复验。按无序身份对与具体出处去重，保留人工冲突和创作者取舍，拒绝借第三者绕过停止。再测排除一个候选后无关疑问多发第 3 请求，改为只随实际拆并传播，保留独立未决。
- 第二次请求到达提供方时分别取消、改稿、停用提供方和中断 Worker 后重启。最初 4 组均安全停止、无业务写入，但回执均缺初判。现复用已核验批次回执，核对任务原因、两次实收、三项已辨认身份、剩余疑问及章节未采用。未知回执不重发。模型停用验证执行资格，不证明真实登录账号隔离或撤权。
- 解决、排除、重复阅读和同源改判各实收两次，初始人工冲突、需取舍及收紧预算各一次。自动停止不表示语义质量已通过，未验证真实模型或 F637 自主补查。未变更 HTTP schema、前端或数据库结构，未跑浏览器、TypeScript 和 MySQL，真实接管竞争及跨账号撤权留作独立验收。
- backend 下执行 `.venv/bin/python -m pytest -q tests/agent_validation/test_identity_{corrections,batches,groups}.py tests/agent_validation/test_dispatch.py::test_unknown` 共 35 项通过。调整传播范围后，单跑 test_identity_corrections.py，分别按 `-k 'independent or identity_rounds or limit or closed or cycle'` 与 `-k 'bridge or repeat or tool or unrelated'` 选取，8 项、4 项通过。同步 7f69ce447 后按 `-k 'identity_rounds and 1'` 复验改稿定位 1 项通过。调整后 `uv run --no-sync pylint app` 为 10.00/10，git diff --check 通过。
