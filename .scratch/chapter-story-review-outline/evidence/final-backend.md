# 修后后端复验

固定提交 `20577a4603dea604bb8c35e6ca1ca20e80682a98`，专用工作树无 .env，复用主工作树的 Python 环境。均为合成数据。S02a 入口 V1 调用业务契约，V2 经隔离 SQLite、公开任务、实际 Worker 和本地受控提供方，按 pytest 节点计数，单节点可能包含多个任务。未调用真实模型，不能外推自主理解质量和真实用量。隔离 MySQL 另计，未将此前 efbbc2b79 的全量结果计入本版。

在固定提交工作树的 backend 目录设置 `UV_PROJECT_ENVIRONMENT` 指向主树 backend/.venv 的绝对路径，确保无外部配置且允许本机回环。以下专项文件按 Git 返回顺序编号，实跑分组为 1–5、6–10 加 12–14、11 加 17–19、15–16 加 20–21，可依次复验。

```sh
git diff --relative --name-only f896864c2 20577a460 -- tests/agent_validation | grep -v mysql > /private/tmp/s06e51-final-list
uv run --no-sync python -m pytest --noconftest -vs $(cat /private/tmp/s06e51-final-list)
uv run --no-sync python -m pytest -q -rs tests/test_chapter_*.py tests/test_story_*.py tests/test_access_migration.py
PYLINTHOME=/private/tmp/s06e51-cache uv run --no-sync pylint app
```

V2 包括 test_auto_lookup（排除 unique_lookup）、test_fact_batches（排除末两项纯契约）、test_later_evidence（仅 later_counterevidence_and_replay 两项），以及 test_handover_outline、test_outline、test_review_delivery、test_review_failures、test_review_progress、test_review_reading、test_semantic_review、test_story_lookup、test_story_new_evidence。其余均属 V1。

Pylint 退出 10，未通过。评分 10.00/10，仍报告 app/schemas/studio/projects.py:256:75 E1101（FieldInfo.value）及 app/services/chapters/tasks.py:442:12 R0916（6/5）。两段代码已用 git show 在 f896864c2 上核实，均源自基线祖先 dd71e17b91。

### 专项结果

21 个文件 232/232 通过，V1 173/173，V2 59/59，四组按上文顺序各通过 111、76、28、17 项，耗时各 249.99、329.66、274.75、320.70 秒。无跳过。

- 新增 `test_manual_outline_reorder_and_merge` 经生成和人工操作重读，重排后保留两个独立提议，合并建议未覆盖原条目，人工合并后保留「灯亮」「门开」两条依据。
- 新增 `test_read_sentence_can_still_lack_a_fact` 中错位或虚构阅读状态均失败。正确回执虽覆盖 [0,8)，第二句「灯亮。」仍缺必要判断。任务正常结束，覆盖与业务目标均未完成，重读只保留「阿旧出场」。
- `test_story_lookup::test_diagnosis_and_delivery` 仍为 F637 三次停止，五次确认。未把程序附加证据计为自主补齐。`test_review_reading` 在第 3 次实收新增原文 [52,75)，两种给定回复分别采用工程师拥有、林渡保管。
- `test_review_delivery` 的「灯亮。阿旧拥有怀表。」四次均正常结束，身份与独立事件全部保留，重复查看额外请求 0。随后大纲尝试改成保管，四次均失败且公开重读未变。每个大纲实收 1 次，估算输入依次为 8739、8739、8491、8739，输出均 284。每个任务限 3 次，结算与释放后无余额占用。下表为事实任务，真实 Token 和费用未知。

| 方式 | 实收请求 | 重复正文字数 | 等待秒 | 输入估算 | 输出估算 | 目标及重读 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 整次 | 2 | 10 | 1.019 | 40547 | 789 | 完成，拥有 |
| 分批 | 3 | 20 | 1.490 | 62347 | 896 | 完成，拥有 |
| 查后空答 | 3 | 20 | 1.493 | 61451 | 563 | 未完成，拥有待核 |
| 中断恢复 | 3 | 20 | 12.330 | 62347 | 896 | 完成，拥有 |

### 修后常规相关回归

以上常规入口收集 301 项，216 通过，85 项因未提供隔离 MySQL 配置跳过，0 失败，442.12 秒。覆盖章节历史、分析任务、权限、剧情事实、迁移等相关常规测试。本版未重跑全部常规用例。
