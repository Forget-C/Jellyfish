# 同版执行明细

仅计 a2318b4a1。复跑见[清单](acceptance.md)，业务结论见[判分](results.md)。

## A 组分母

全部节点断言通过。前三列各执行一次，末列每个节点三次。首版 fb213a68f 仅有 810 个节点，非 F637 按 story 文件与其他文件拆组，分别为 317、446。修后按各文件首轮回环请求数加节点数从大到小依次分给累计值最低的进程。各进程临时目录独立，文件名链接到断言。

| 开发验证文件 | 组一 | 组二 | 组三 | F637 每轮 |
| --- | ---: | ---: | ---: | ---: |
| [test_budget.py](../../../backend/tests/agent_validation/test_budget.py) | 15 | 0 | 0 | 0 |
| [test_candidate_book.py](../../../backend/tests/agent_validation/test_candidate_book.py) | 0 | 0 | 6 | 0 |
| [test_capacity.py](../../../backend/tests/agent_validation/test_capacity.py) | 0 | 36 | 0 | 0 |
| [test_chapter_evidence.py](../../../backend/tests/agent_validation/test_chapter_evidence.py) | 6 | 0 | 0 | 0 |
| [test_chapter_handoff.py](../../../backend/tests/agent_validation/test_chapter_handoff.py) | 0 | 0 | 15 | 0 |
| [test_chapter_identity_profiles.py](../../../backend/tests/agent_validation/test_chapter_identity_profiles.py) | 0 | 0 | 16 | 0 |
| [test_chapter_owner_review.py](../../../backend/tests/agent_validation/test_chapter_owner_review.py) | 0 | 0 | 19 | 0 |
| [test_chapter_project_boundary.py](../../../backend/tests/agent_validation/test_chapter_project_boundary.py) | 0 | 5 | 0 | 0 |
| [test_chapter_relations.py](../../../backend/tests/agent_validation/test_chapter_relations.py) | 0 | 0 | 64 | 0 |
| [test_chapter_story_facts.py](../../../backend/tests/agent_validation/test_chapter_story_facts.py) | 0 | 0 | 5 | 0 |
| [test_compaction.py](../../../backend/tests/agent_validation/test_compaction.py) | 0 | 3 | 0 | 0 |
| [test_correction_stop.py](../../../backend/tests/agent_validation/test_correction_stop.py) | 0 | 15 | 0 | 0 |
| [test_dispatch.py](../../../backend/tests/agent_validation/test_dispatch.py) | 7 | 0 | 0 | 0 |
| [test_event_review.py](../../../backend/tests/agent_validation/test_event_review.py) | 0 | 13 | 0 | 0 |
| [test_extension.py](../../../backend/tests/agent_validation/test_extension.py) | 0 | 17 | 0 | 3 |
| [test_fact_batches.py](../../../backend/tests/agent_validation/test_fact_batches.py) | 0 | 10 | 0 | 0 |
| [test_fact_combinations.py](../../../backend/tests/agent_validation/test_fact_combinations.py) | 0 | 4 | 0 | 0 |
| [test_fact_coverage.py](../../../backend/tests/agent_validation/test_fact_coverage.py) | 0 | 0 | 8 | 0 |
| [test_fact_handover.py](../../../backend/tests/agent_validation/test_fact_handover.py) | 0 | 38 | 0 | 0 |
| [test_fact_holdout.py](../../../backend/tests/agent_validation/test_fact_holdout.py) | 2 | 0 | 0 | 0 |
| [test_fact_resume.py](../../../backend/tests/agent_validation/test_fact_resume.py) | 0 | 0 | 16 | 0 |
| [test_fact_review_variants.py](../../../backend/tests/agent_validation/test_fact_review_variants.py) | 6 | 0 | 0 | 0 |
| [test_fact_use.py](../../../backend/tests/agent_validation/test_fact_use.py) | 9 | 0 | 0 | 0 |
| [test_finish.py](../../../backend/tests/agent_validation/test_finish.py) | 6 | 0 | 0 | 0 |
| [test_full_path.py](../../../backend/tests/agent_validation/test_full_path.py) | 5 | 0 | 0 | 0 |
| [test_goal.py](../../../backend/tests/agent_validation/test_goal.py) | 0 | 6 | 0 | 0 |
| [test_handover.py](../../../backend/tests/agent_validation/test_handover.py) | 8 | 0 | 0 | 0 |
| [test_identity_clues.py](../../../backend/tests/agent_validation/test_identity_clues.py) | 0 | 0 | 7 | 0 |
| [test_identity_inquiry.py](../../../backend/tests/agent_validation/test_identity_inquiry.py) | 17 | 0 | 0 | 0 |
| [test_later_evidence.py](../../../backend/tests/agent_validation/test_later_evidence.py) | 0 | 7 | 0 | 0 |
| [test_owner_correction.py](../../../backend/tests/agent_validation/test_owner_correction.py) | 0 | 2 | 0 | 0 |
| [test_reference_chain.py](../../../backend/tests/agent_validation/test_reference_chain.py) | 0 | 0 | 6 | 0 |
| [test_reference_submissions.py](../../../backend/tests/agent_validation/test_reference_submissions.py) | 0 | 0 | 19 | 0 |
| [test_reserve.py](../../../backend/tests/agent_validation/test_reserve.py) | 0 | 6 | 0 | 0 |
| [test_retry.py](../../../backend/tests/agent_validation/test_retry.py) | 0 | 12 | 0 | 0 |
| [test_source_coverage.py](../../../backend/tests/agent_validation/test_source_coverage.py) | 0 | 0 | 5 | 0 |
| [test_stagnation.py](../../../backend/tests/agent_validation/test_stagnation.py) | 0 | 0 | 10 | 0 |
| [test_story_adoption.py](../../../backend/tests/agent_validation/test_story_adoption.py) | 5 | 0 | 0 | 0 |
| [test_story_autonomy.py](../../../backend/tests/agent_validation/test_story_autonomy.py) | 0 | 0 | 0 | 15 |
| [test_story_batches.py](../../../backend/tests/agent_validation/test_story_batches.py) | 6 | 0 | 0 | 0 |
| [test_story_binding.py](../../../backend/tests/agent_validation/test_story_binding.py) | 4 | 0 | 0 | 0 |
| [test_story_boundary.py](../../../backend/tests/agent_validation/test_story_boundary.py) | 0 | 0 | 12 | 4 |
| [test_story_causes.py](../../../backend/tests/agent_validation/test_story_causes.py) | 5 | 0 | 0 | 0 |
| [test_story_combinations.py](../../../backend/tests/agent_validation/test_story_combinations.py) | 0 | 0 | 5 | 0 |
| [test_story_conflicts.py](../../../backend/tests/agent_validation/test_story_conflicts.py) | 0 | 4 | 0 | 0 |
| [test_story_correction.py](../../../backend/tests/agent_validation/test_story_correction.py) | 18 | 0 | 0 | 0 |
| [test_story_coverage.py](../../../backend/tests/agent_validation/test_story_coverage.py) | 0 | 10 | 0 | 0 |
| [test_story_delivery.py](../../../backend/tests/agent_validation/test_story_delivery.py) | 0 | 4 | 0 | 0 |
| [test_story_events.py](../../../backend/tests/agent_validation/test_story_events.py) | 0 | 7 | 0 | 0 |
| [test_story_evidence.py](../../../backend/tests/agent_validation/test_story_evidence.py) | 0 | 5 | 0 | 0 |
| [test_story_f637.py](../../../backend/tests/agent_validation/test_story_f637.py) | 0 | 1 | 0 | 0 |
| [test_story_handover.py](../../../backend/tests/agent_validation/test_story_handover.py) | 0 | 0 | 4 | 0 |
| [test_story_holdout.py](../../../backend/tests/agent_validation/test_story_holdout.py) | 2 | 0 | 0 | 0 |
| [test_story_information.py](../../../backend/tests/agent_validation/test_story_information.py) | 0 | 0 | 5 | 0 |
| [test_story_integrity.py](../../../backend/tests/agent_validation/test_story_integrity.py) | 26 | 0 | 0 | 0 |
| [test_story_large.py](../../../backend/tests/agent_validation/test_story_large.py) | 9 | 0 | 0 | 0 |
| [test_story_location.py](../../../backend/tests/agent_validation/test_story_location.py) | 0 | 0 | 11 | 0 |
| [test_story_lookup.py](../../../backend/tests/agent_validation/test_story_lookup.py) | 0 | 5 | 0 | 0 |
| [test_story_new_evidence.py](../../../backend/tests/agent_validation/test_story_new_evidence.py) | 0 | 6 | 0 | 0 |
| [test_story_owner_matrix.py](../../../backend/tests/agent_validation/test_story_owner_matrix.py) | 0 | 0 | 25 | 0 |
| [test_story_owner_review.py](../../../backend/tests/agent_validation/test_story_owner_review.py) | 0 | 0 | 6 | 0 |
| [test_story_periods.py](../../../backend/tests/agent_validation/test_story_periods.py) | 0 | 0 | 4 | 0 |
| [test_story_publication.py](../../../backend/tests/agent_validation/test_story_publication.py) | 5 | 0 | 0 | 0 |
| [test_story_references.py](../../../backend/tests/agent_validation/test_story_references.py) | 4 | 0 | 0 | 0 |
| [test_story_release.py](../../../backend/tests/agent_validation/test_story_release.py) | 0 | 0 | 2 | 3 |
| [test_story_resume.py](../../../backend/tests/agent_validation/test_story_resume.py) | 0 | 15 | 0 | 0 |
| [test_story_retention.py](../../../backend/tests/agent_validation/test_story_retention.py) | 5 | 0 | 0 | 0 |
| [test_story_schedule.py](../../../backend/tests/agent_validation/test_story_schedule.py) | 0 | 8 | 0 | 0 |
| [test_story_scoring.py](../../../backend/tests/agent_validation/test_story_scoring.py) | 0 | 0 | 10 | 0 |
| [test_story_staged.py](../../../backend/tests/agent_validation/test_story_staged.py) | 11 | 0 | 0 | 6 |
| [test_story_stop.py](../../../backend/tests/agent_validation/test_story_stop.py) | 0 | 0 | 14 | 16 |
| [test_story_strategies.py](../../../backend/tests/agent_validation/test_story_strategies.py) | 42 | 0 | 0 | 0 |
| [test_story_ten.py](../../../backend/tests/agent_validation/test_story_ten.py) | 12 | 0 | 0 | 0 |
| 合计 | 235 | 239 | 294 | 47 |

## F637 三轮

按 [43 号票定版](../issues/43-autonomy-limits.md)的同一场景查停止、采用及确认。下列节点按此次收集顺序，模块前缀 test_story_ 省略，extension 对应 test_extension。回环列含准备请求，三轮相同。每轮列主任务号前八位、估算输入/输出和预算秒。未打印主号和预算的八例按节点定位，未知量不记零。

| 节点 | 回环 | 请求/工具/修正 | 一 | 二 | 三 |
| --- | ---: | --- | --- | --- | --- |
| `autonomy.threshold[3-repair-owner]` | 3 | 3/3/0 | 38d5ad60 66187/2250 0.283 | bcb2e9e0 66171/2250 0.667 | 5e3af396 66179/2250 0.548 |
| `autonomy.threshold[3-repair-care]` | 3 | 3/3/0 | 9c88beb8 66187/2251 0.268 | 4e0798e3 66187/2251 0.408 | 90065f30 66187/2251 0.425 |
| `autonomy.threshold[3-gap-owner]` | 3 | 3/3/0 | 79d00fe9 66187/2331 0.336 | b0509b92 66187/2331 0.61 | 3acadb4b 66187/2331 1.097 |
| `autonomy.threshold[3-gap-care]` | 3 | 3/3/0 | cc245809 66179/2329 0.268 | 0ddedbf1 66187/2329 0.464 | 651ea9ef 66179/2329 0.496 |
| `autonomy.threshold[4-repair-owner]` | 4 | 4/4/1 | 0cb136a1 94837/2501 0.304 | 0895d9e4 94837/2501 0.59 | 4e9e6cb7 94829/2501 0.512 |
| `autonomy.threshold[4-repair-care]` | 4 | 4/4/1 | c6b88169 94841/2499 0.324 | 1f351298 94841/2499 0.367 | bbec9da6 94833/2499 0.44 |
| `autonomy.threshold[4-gap-owner]` | 4 | 4/3/0 | ba1face5 95010/2347 0.299 | f6805a4d 95010/2347 0.334 | d0feaa4d 95010/2347 0.382 |
| `autonomy.threshold[4-gap-care]` | 4 | 4/3/0 | 1115a831 95004/2345 0.293 | 13c0cd58 95004/2345 0.562 | 744402f7 95004/2345 0.351 |
| `autonomy.threshold[5-repair-owner]` | 5 | 5/4/1 | b0b5aec2 126522/2517 0.335 | 46e39862 126514/2517 0.724 | 040b5938 126514/2517 0.409 |
| `autonomy.threshold[5-repair-care]` | 5 | 5/4/1 | 882d160e 126522/2515 0.338 | 1f5e6a7a 126522/2515 0.368 | 1891ea0f 126514/2515 0.458 |
| `autonomy.threshold[5-gap-owner]` | 4 | 4/3/0 | f2d5b7a6 95010/2347 0.279 | fd6d8014 95010/2347 0.333 | 60a086c6 95010/2347 0.333 |
| `autonomy.threshold[5-gap-care]` | 4 | 4/3/0 | 94d3e82e 95004/2345 0.28 | 04cc9e22 94996/2345 0.668 | b04cbe5f 95004/2345 0.318 |
| `autonomy.order` | 3 | 3/3/0 | f35b4998 64920/992 0.236 | 5c171f0f 64920/992 0.3 | 6b016013 64920/992 0.439 |
| `autonomy.before_supplement[cancel]` | 3 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `autonomy.before_supplement[source]` | 3 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `boundary.boundary[E-4_0]` | 4 | 4/4/1 | 587f00e3 103220/2171 0.297 | 8ca71c56 103212/2171 0.39 | 4722cbcc 103220/2171 0.342 |
| `boundary.boundary[E-5]` | 4 | 4/4/1 | c8520dcc 103346/2171 0.309 | 1917cbaa 103346/2171 0.352 | d0f65138 103330/2171 0.363 |
| `boundary.boundary[C-6]` | 5 | 5/4/1 | 3f00c5f5 135078/2172 0.348 | 5e6e34f8 135078/2172 0.346 | e64c1d2b 135062/2172 0.508 |
| `boundary.boundary[F-3]` | 3 | 3/4/1 | a5ddd6f7 73484/2076 0.326 | 405c50fb 73484/2076 0.398 | 5a9970e0 73492/2076 0.289 |
| `release.release[3]` | 3 | 3/3/1 | b0cb65d8 71364/1895 0.45 | 0feea9e4 71364/1895 0.423 | bc602984 71372/1895 0.374 |
| `release.release[4]` | 4 | 4/4/1 | d61d73f6 101160/2144 0.426 | c7a943ca 101176/2144 0.334 | 38988d51 101176/2144 0.834 |
| `release.release[5]` | 5 | 5/4/1 | a939c091 134686/2160 0.441 | 5f226ff6 134686/2160 0.459 | 4a4f4b02 134694/2160 0.353 |
| `staged.before_adoption[4-cancel]` | 4 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `staged.before_adoption[4-source]` | 4 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `staged.worker_stops[diagnosis-3]` | 2 | 2/1/0 | 09e3dee4 42979/800 0.212 | 1d945aec 42979/800 0.222 | eb4c089a 42971/800 0.208 |
| `staged.worker_stops[missing-3]` | 3 | 3/2/0 | 0bcd54ba 66187/905 0.284 | c5bf726b 66187/905 0.253 | 6cd205c1 66187/905 0.399 |
| `staged.worker_stops[reference-3]` | 3 | 3/2/0 | 1e9e112e 66179/905 0.357 | 8ef8b687 66179/905 0.259 | 10bc520a 66187/905 0.293 |
| `staged.worker_stops[counter-3]` | 3 | 3/2/0 | 7276da83 66179/905 0.276 | e115a1e0 66163/905 0.264 | 286a793c 66179/905 0.313 |
| `stop.idle[3-厂房]` | 3 | 3/3/1 | f522c235 77286/1865 0.281 | e405f2c0 77286/1865 0.371 | 715f52d3 77278/1865 0.38 |
| `stop.idle[3-车间]` | 3 | 3/3/1 | 158b75ad 77463/1865 0.305 | 12c17f8f 77439/1865 0.343 | bfb05558 77463/1865 0.315 |
| `stop.idle[3-None]` | 3 | 3/2/1 | 7973b1db 80421/1859 0.261 | 0e2d1d21 80421/1859 0.287 | 99803ef8 80421/1859 0.435 |
| `stop.same_issue[3-repeat-无进展]` | 2 | 2/2/1 | 1cb00c27 48882/1915 0.238 | fc5fd25d 48882/1915 0.372 | 2a11f8aa 48882/1915 0.238 |
| `stop.same_issue[3-reverse-判断往返]` | 3 | 3/3/2 | be829288 80459/2140 0.41 | 16e383e9 80451/2140 0.27 | 5ce5516b 80459/2140 0.418 |
| `stop.same_issue[3-remove-未决关系不可直接删除]` | 2 | 2/2/1 | 3bc4d6d6 48882/1847 0.244 | 9eb4e1d3 48882/1847 0.232 | a2165289 48882/1847 0.261 |
| `stop.boundary[3]` | 3 | 3/3/1 | a5f7e056 72761/1895 0.368 | 80154eae 72761/1895 0.535 | 70056d03 72761/1895 0.342 |
| `stop.boundary[8]` | 4 | 4/4/1 | 6affa7a7 103154/2159 0.33 | db558888 103146/2159 0.485 | a99d7a02 103154/2159 0.324 |
| `stop.limit[3-limit0-剩余额度不足以复核]` | 1 | 1/1/0 | b3b8c83b 20946/1687 0.181 | c14197d0 20946/1687 0.297 | e9ae4be0 20946/1687 0.2 |
| `stop.limit[3-limit1-任务输入 Token 额度不足]` | 1 | 1/1/0 | fd3eef82 20816/1687 0.193 | eba6cebf 20816/1687 0.35 | a4f92dec 20816/1687 0.234 |
| `stop.denied[3]` | 2 | 2/2/1 | a595d6a5 48166/1794 0.297 | 7f05ed67 48166/1794 0.341 | 632f739c 48166/1794 0.477 |
| `stop.cancel_refresh` | 2 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `stop.done_with_pending_issue[3]` | 2 | 2/1/1 | ed79a04a 48878/1703 0.244 | c7db08bc 48878/1703 0.344 | 148fbb44 48878/1703 0.691 |
| `stop.missing_review[3-stop--末次回复缺失或截断，尚未完成必要复核]` | 2 | 2/1/1 | 0dbc9077 48878/1689 0.252 | 9576d3e5 48878/1689 0.389 | 97dbb800 48878/1689 0.369 |
| `stop.missing_review[3-length-{"done": true-后续响应截断，请复核未决范围后重试]` | 2 | 2/1/1 | 7859f679 48878/1702 0.292 | 4c3b7917 48878/1702 0.349 | 979008aa 48878/1702 0.497 |
| `stop.empty_review_keeps_previous_handover[3]` | 3 | 2/1/1 | 47c7ba8f 50066/1689 0.209 | 9fc50d1c 50066/1689 0.197 | f2cd3736 50066/1689 0.356 |
| `test_extension.repair_after_evidence[reject]` | 3 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `test_extension.repair_after_evidence[stop]` | 3 | 未打印 | 缺主号 | 缺主号 | 缺主号 |
| `test_extension.repair_after_evidence[revoke]` | 3 | 未打印 | 缺主号 | 缺主号 | 缺主号 |

## B 组脚本

仅列修后同版。无特别标注者首轮通过。每个文件在 front 目录用 node 运行，按[清单](acceptance.md)配置环境。两路独立端口分别从 32700 和 32800 起，不共用输出目录。单独复跑可使用脚本原端口。

| 文件 | 结果 |
| --- | --- |
| [chapterDelivery](../../../front/tests/chapterDelivery.browser.mjs) | 失败 |
| [chapterDeliveryProgress](../../../front/tests/chapterDeliveryProgress.browser.mjs) | 通过 |
| [chapterHistoryReview](../../../front/tests/chapterHistoryReview.browser.mjs) | 通过 |
| [chapterParticipants](../../../front/tests/chapterParticipants.browser.mjs) | 通过 |
| [chapterPartialAdoption](../../../front/tests/chapterPartialAdoption.browser.mjs) | 通过 |
| [chapterFactLayouts](../../../front/tests/chapterFactLayouts.browser.mjs) | 通过 |
| [chapterRelations](../../../front/tests/chapterRelations.browser.mjs) | 通过 |
| [chapterOwnership](../../../front/tests/chapterOwnership.browser.mjs) | 通过 |
| [chapterFactEntries](../../../front/tests/chapterFactEntries.browser.mjs) | 通过 |
| [chapterConflicts](../../../front/tests/chapterConflicts.browser.mjs) | 通过 |
| [chapterDraftRecovery](../../../front/tests/chapterDraftRecovery.browser.mjs) | 通过 |
| [chapterDeliveries](../../../front/tests/chapterDeliveries.browser.mjs) | 通过 |
| [chapterFactUses](../../../front/tests/chapterFactUses.browser.mjs) | 通过 |
| [chapterCounterevidence](../../../front/tests/chapterCounterevidence.browser.mjs) | 通过 |
| [chapterStates](../../../front/tests/chapterStates.browser.mjs) | 通过 |
| [chapterOccurrences](../../../front/tests/chapterOccurrences.browser.mjs) | 通过 |
| [chapterStatements](../../../front/tests/chapterStatements.browser.mjs) | 通过 |
| [chapterStorage](../../../front/tests/chapterStorage.browser.mjs) | 通过 |
| [chapterRestoreResult](../../../front/tests/chapterRestoreResult.browser.mjs) | 通过 |
| [chapterUnderstandingHistory](../../../front/tests/chapterUnderstandingHistory.browser.mjs) | 通过 |
| [chapterSaveScope](../../../front/tests/chapterSaveScope.browser.mjs) | 通过 |
| [chapterBatchReferences](../../../front/tests/chapterBatchReferences.browser.mjs) | 通过 |
| [chapterAnalysisRetry](../../../front/tests/chapterAnalysisRetry.browser.mjs) | 通过 |
| [chapterAccess](../../../front/tests/chapterAccess.browser.mjs) | 通过 |
| [chapterDraftOwnership](../../../front/tests/chapterDraftOwnership.browser.mjs) | 通过 |
| [chapterRelocation](../../../front/tests/chapterRelocation.browser.mjs) | 失败 |
| [chapterSourceLayouts](../../../front/tests/chapterSourceLayouts.browser.mjs) | 通过 |
| [chapterStoryFacts](../../../front/tests/chapterStoryFacts.browser.mjs) | 通过 |
| [chapterFactHistory](../../../front/tests/chapterFactHistory.browser.mjs) | 通过 |
| [chapterConfirmations](../../../front/tests/chapterConfirmations.browser.mjs) | 通过 |
| [chapterFactDraft](../../../front/tests/chapterFactDraft.browser.mjs) | 通过 |
| [chapterLocalDrafts](../../../front/tests/chapterLocalDrafts.browser.mjs) | 通过 |
| [chapterFactReferences](../../../front/tests/chapterFactReferences.browser.mjs) | 通过 |
| [chapterFactCitations](../../../front/tests/chapterFactCitations.browser.mjs) | 通过 |
| [chapterArchive](../../../front/tests/chapterArchive.browser.mjs) | 通过 |
| [chapterIdeaRecovery](../../../front/tests/chapterIdeaRecovery.browser.mjs) | 通过 |
| [chapterCondensedDraft](../../../front/tests/chapterCondensedDraft.browser.mjs) | 通过 |
| [chapterReadingLifecycle](../../../front/tests/chapterReadingLifecycle.browser.mjs) | 通过 |
| [generationCanvasSave](../../../front/tests/generationCanvasSave.browser.mjs) | 通过 |
| [canvasDraftOwnership](../../../front/tests/canvasDraftOwnership.browser.mjs) | 通过 |
| [chapterReviewNavigation](../../../front/tests/chapterReviewNavigation.browser.mjs) | 通过 |
| [chapterHistory](../../../front/tests/chapterHistory.browser.mjs) | 通过 |
| [chapterLegacyFacts](../../../front/tests/chapterLegacyFacts.browser.mjs) | 通过 |
| [chapterSave](../../../front/tests/chapterSave.browser.mjs) | 通过 |
| [chapterReceipts](../../../front/tests/chapterReceipts.browser.mjs) | 通过 |

## C 组交错

使用 MySQL 8.0.39，READ COMMITTED，可读 performance_schema 的临时测试主体，容器 jelly-s06d-64cl 绑定 127.0.0.1:33664，数据置于 tmpfs。三个并行进程，每次运行一个节点，独占刚创建的无表库，API、Worker 及回环提供方均由夹具按例启停。无实际业务数据、真实模型或媒体调用，未改变正式预算。设 ROOT 为项目目录，WORK 为全新空目录，PY 为既有虚拟环境解释器。分别收集两批，第一批跑一次，第二批跑三轮。每次切换到新建空库再按收集出的完整节点名运行。

```sh
git -C "$ROOT" archive a2318b4a1d0b37c5c4c27b81fb56bf97c1bbfbb8 backend | tar -x -C "$WORK"
cd "$WORK/backend"
export UV_NO_SYNC=1 PYTHONDONTWRITEBYTECODE=1
PY="$ROOT/backend/.venv/bin/python"
"$PY" -m pytest -p no:cacheprovider --collect-only -q tests/agent_validation/test_mysql_fact_delivery.py tests/agent_validation/test_mysql_story_takeover.py tests/agent_validation/test_mysql_story_edits.py::test_replay_edit
"$PY" -m pytest -p no:cacheprovider --collect-only -q tests/agent_validation/test_mysql_fact_budget.py tests/agent_validation/test_mysql_budget.py::test_extension_during_takeover
JELLYFISH_TEST_MYSQL_URL="mysql+aiomysql://$DB_USER:$DB_PASSWORD@127.0.0.1:33664/jellyfish_check_s64cl_$case" "$PY" -m pytest -p no:cacheprovider -q "$node"
```

| 序号 | 节点 | 原始结果 |
| --- | --- | --- |
| a1 | `test_mysql_fact_delivery.py::test_fact_delivery` | 1 passed in 9.90s |
| a2 | `test_mysql_fact_delivery.py::test_reference_change_during_lookup[before]` | 1 passed in 10.80s |
| a3 | `test_mysql_fact_delivery.py::test_reference_change_during_lookup[after]` | 1 passed in 10.89s |
| a4 | `test_mysql_fact_delivery.py::test_replay_during_correction` | 1 passed in 9.79s |
| a5 | `test_mysql_fact_delivery.py::test_same_second_analysis_history` | 1 passed in 6.10s |
| a6 | `test_mysql_story_takeover.py::test_resume_edit[before]` | 1 passed in 10.39s |
| a7 | `test_mysql_story_takeover.py::test_resume_edit[after]` | 1 passed in 10.09s |
| a8 | `test_mysql_story_takeover.py::test_protect_change[manual]` | 1 passed in 9.88s |
| a9 | `test_mysql_story_takeover.py::test_protect_change[version]` | 1 passed in 10.44s |
| a10 | `test_mysql_story_takeover.py::test_protect_change[cancel]` | 1 passed in 10.17s |
| a11 | `test_mysql_story_edits.py::test_replay_edit` | 1 passed in 8.25s |
| a12 | `test_mysql_fact_budget.py::test_last_fact_allowance[requests-\u6a21\u578b\u8bf7\u6c42\u6b21\u6570-False]` | 1 passed in 11.40s |
| a13 | `test_mysql_fact_budget.py::test_last_fact_allowance[tools-\u5de5\u5177\u6b21\u6570-False]` | 1 passed in 11.41s |
| a14 | `test_mysql_fact_budget.py::test_last_fact_allowance[restart]` | 1 passed in 13.55s |
| a15 | `test_mysql_fact_budget.py::test_last_fact_allowance[corrections-\u81ea\u4e3b\u4fee\u6b63\u8f6e\u6b21-False]` | 1 passed in 11.50s |
| a16 | `test_mysql_fact_budget.py::test_fact_budget_takeover[unknown-3]` | 1 passed in 12.68s |
| a17 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-2]` | 1 passed in 13.49s |
| a18 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-3]` | 1 passed in 13.20s |
| a19 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-4]` | 1 passed in 13.31s |
| a20 | `test_mysql_budget.py::test_extension_during_takeover` | 1 passed in 13.35s |
| a21 | `test_mysql_fact_budget.py::test_last_fact_allowance[requests-\u6a21\u578b\u8bf7\u6c42\u6b21\u6570-False]` | 1 passed in 11.25s |
| a22 | `test_mysql_fact_budget.py::test_last_fact_allowance[tools-\u5de5\u5177\u6b21\u6570-False]` | 1 passed in 11.43s |
| a23 | `test_mysql_fact_budget.py::test_last_fact_allowance[restart]` | 1 passed in 13.95s |
| a24 | `test_mysql_fact_budget.py::test_last_fact_allowance[corrections-\u81ea\u4e3b\u4fee\u6b63\u8f6e\u6b21-False]` | 1 passed in 11.58s |
| a25 | `test_mysql_fact_budget.py::test_fact_budget_takeover[unknown-3]` | 1 passed in 12.73s |
| a26 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-2]` | 1 passed in 13.33s |
| a27 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-3]` | 1 passed in 13.32s |
| a28 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-4]` | 1 passed in 12.94s |
| a29 | `test_mysql_budget.py::test_extension_during_takeover` | 1 passed in 13.31s |
| a30 | `test_mysql_fact_budget.py::test_last_fact_allowance[requests-\u6a21\u578b\u8bf7\u6c42\u6b21\u6570-False]` | 1 passed in 11.43s |
| a31 | `test_mysql_fact_budget.py::test_last_fact_allowance[tools-\u5de5\u5177\u6b21\u6570-False]` | 1 passed in 11.51s |
| a32 | `test_mysql_fact_budget.py::test_last_fact_allowance[restart]` | 1 passed in 13.75s |
| a33 | `test_mysql_fact_budget.py::test_last_fact_allowance[corrections-\u81ea\u4e3b\u4fee\u6b63\u8f6e\u6b21-False]` | 1 passed in 11.73s |
| a34 | `test_mysql_fact_budget.py::test_fact_budget_takeover[unknown-3]` | 1 passed in 12.73s |
| a35 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-2]` | 1 passed in 13.55s |
| a36 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-3]` | 1 passed in 13.23s |
| a37 | `test_mysql_fact_budget.py::test_fact_budget_takeover[return-2-4]` | 1 passed in 12.80s |
| a38 | `test_mysql_budget.py::test_extension_during_takeover` | 1 passed in 12.73s |

## D 组异常节点


星号表示首轮纯 S02d 抽测，未标星为第二轮逐项补测。节点可在 backend 以 uv run --no-sync pytest -q 单独复核。

```text
* tests/test_canvas_mcp_file_export.py::test_mcp_exports_decodable_video_and_multiple_originals[independent]
  tests/test_canvas_mcp_file_export.py::test_mcp_shows_historical_media_but_refuses_foreign_originals[independent]
* tests/test_canvas_mcp_media.py::test_mcp_reuses_generated_first_frame_across_free_canvases[independent]
* tests/test_canvas_mcp_model_discovery.py::test_mcp_generates_video_with_selected_text_and_image_outputs[independent]
* tests/test_canvas_mcp_shared_asset_images.py::test_mcp_creates_and_reuses_shared_assets_from_free_canvas_images[independent]
  tests/test_canvas_mcp_shared_asset_images.py::test_mcp_rejects_ineligible_image_without_creating_asset[independent]
* tests/services/generation/runtime/test_text_chat_streaming.py::test_text_lab_streams_from_selected_gateway[revoked]
* tests/services/generation/test_entity_gate.py::test_asset_image_slot_accepts_slot_owned_by_target_asset
* tests/services/test_task_files.py::test_business_adoption_rejects_deleted_and_wrong_media
* tests/test_canvas_acceptance_requirements.py::test_criteria_are_not_generation_instructions[independent]
* tests/test_canvas_acceptance_requirements.py::test_criteria_are_not_generation_instructions[scene]
* tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-input]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-product]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-quality]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-bad_quality]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-historical]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-silent]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-decline]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-stale]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-outside]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-incomplete]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-batch]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-materials]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-cancel_partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-direct]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-rules]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-after_materials]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-advice]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-after]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-choose]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[independent-False-draft]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-input]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-product]
* tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-quality]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-bad_quality]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-historical]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-silent]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-decline]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-stale]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-outside]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-incomplete]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-batch]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-materials]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-cancel_partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-direct]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-rules]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-after_materials]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-advice]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-after]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-choose]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-False-draft]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-True-materials]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-True-partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-True-cancel_partial]
  tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-True-stale]
* tests/test_canvas_assistant_checks_api.py::test_one_time_assistant_check[scene-True-after_materials]
* tests/test_canvas_assistant_versioned_api.py::test_assistant_partial_approval_uses_original_version_and_actual_receipt[False-True-True-False]
  tests/test_canvas_assistant_versioned_api.py::test_assistant_partial_approval_uses_original_version_and_actual_receipt[True-False-True-False]
* tests/test_canvas_batch_checks.py::test_batch_check_counts_one_input_four_outputs_and_one_import
* tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[reject-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[conflict-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[stop-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[approve-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[quality-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[materials-independent]
  tests/test_canvas_check_rework.py::test_rework_requires_actual_edit_and_manual_regeneration[joint-independent]
* tests/test_canvas_design_retirement.py::test_same_catalog_and_rejection_after_upgrade
* tests/test_canvas_input_requirements.py::test_input_check_uses_effective_video_parameters_not_omitted_preferences
* tests/test_canvas_mcp.py::test_canvas_mcp_lists_free_canvases_and_rejects_project_documents
* tests/test_canvas_mcp_generation_runs.py::test_mcp_reconnect_reads_output_completed_while_connection_closed[independent]
* tests/test_canvas_mcp_lifecycle.py::test_mcp_delete_respects_active_run
* tests/test_canvas_mcp_shared_asset_settings.py::test_mcp_creates_and_retrieves_settings_for_every_shared_asset_kind[independent]
  tests/test_canvas_mcp_shared_asset_settings.py::test_mcp_rejects_private_or_conflicting_shared_asset_creation[independent]
* tests/test_canvas_mcp_shared_assets.py::test_mcp_can_select_published_copy_but_cannot_use_project_original[independent]
* tests/test_canvas_mcp_upload.py::test_mcp_upload_recovers_same_file_and_binds_local_media[independent]
* tests/test_canvas_retirement_upgrade.py::test_guard_all_writers_before_expiring_affected_turns
  tests/test_canvas_retirement_upgrade.py::test_chapter_delivery_refuses_only_expired_candidates[retired]
  tests/test_canvas_retirement_upgrade.py::test_chapter_delivery_refuses_only_expired_candidates[standard]
  tests/test_canvas_retirement_upgrade.py::test_chapter_delivery_refuses_only_expired_candidates[manual]
  tests/test_canvas_retirement_upgrade.py::test_upgrade_retains_unaffected_groups_and_history
  tests/test_canvas_retirement_upgrade.py::test_manual_upgrade_blocks_old_writers_before_expiring_pending_edits
  tests/test_canvas_retirement_upgrade.py::test_manual_upgrade_checks_frozen_writes_after_document_has_changed
  tests/test_canvas_retirement_upgrade.py::test_manual_upgrade_defers_approved_generation_and_expires_unaccepted_preview
  tests/test_canvas_retirement_upgrade.py::test_manual_upgrade_closes_conflict_retries_only_for_old_requirements
* tests/test_canvas_shot_prompt_draft.py::test_shot_prompt_uses_only_approved_sources
* tests/test_database_baseline_business.py::test_new_project_reads_current_canvas_assets_and_production[sqlite]
* tests/test_entities_api_responses.py::test_create_actor_entity_returns_created_envelope
  tests/test_entities_api_responses.py::test_get_actor_entity_not_found_returns_api_response
  tests/test_entities_api_responses.py::test_create_entity_invalid_entity_type_returns_api_response
* tests/test_generation_canvas_audio_capability.py::test_audio_declarations_do_not_open_unconnected_reference_input
* tests/test_generation_canvas_carried_images.py::test_worker_freezes_carried_image_and_text_model_field_reference
* tests/test_generation_canvas_check_sound.py::test_sound_text_classifier_needs_real_source_evidence_and_uses_frozen_capability
* tests/test_generation_canvas_dag.py::test_missing_positions_block_consumer_and_admitted_files_remain_pinned
* tests/test_generation_canvas_images.py::test_actual_image_subset_uses_identity_order_and_never_replaces_literal_words[sources0-expected0]
  tests/test_generation_canvas_images.py::test_actual_image_subset_uses_identity_order_and_never_replaces_literal_words[sources1-expected1]
  tests/test_generation_canvas_images.py::test_image_edit_checks_new_adoption_and_sends_mode_size[app-handler]
  tests/test_generation_canvas_images.py::test_image_precheck_reports_actual_reference_capacity_without_truncation
  tests/test_generation_canvas_images.py::test_kling_image_worker_uses_new_submit_and_task_query[True-success]
  tests/test_generation_canvas_images.py::test_image_v2_independent_adoption_freezes_text_and_selected_image_order
* tests/test_generation_canvas_journey.py::test_text_then_image_then_video_uses_completed_outputs_and_preview[None]
* tests/test_generation_canvas_mixed.py::test_fixed_model_image_and_named_shot_run_only_adopted_video
* tests/test_generation_canvas_objects.py::test_named_descriptions_keep_identity_in_actual_image_request[False-\u5bf9\u8c61\uff1a\u5c0f\u96ea\uff08alice\uff0ccharacter\uff09\n\u7ea2\u8863\uff0c\u6c89\u9ed8\u3002\n\u5bf9\u8c61\uff1a\u5c0f\u674e\uff08bob\uff0ccharacter\uff09\n\u84dd\u8863\uff0c\u5fae\u7b11\u3002]
  tests/test_generation_canvas_objects.py::test_named_descriptions_keep_identity_in_actual_image_request[True-\u5bf9\u8c61\uff1a\u5c0f\u674e\uff08bob\uff0ccharacter\uff09\n\u84dd\u8863\uff0c\u5fae\u7b11\u3002\n\u5bf9\u8c61\uff1a\u5c0f\u96ea\uff08alice\uff0ccharacter\uff09\n\u7ea2\u8863\uff0c\u6c89\u9ed8\u3002]
* tests/test_generation_canvas_post_continuity_checks.py::test_frame_and_process_standards_use_their_own_evidence
* tests/test_generation_canvas_post_video_checks.py::test_post_check_sends_audio_free_video_and_validates_evidence_ranges[qwen3-vl-plus-prompt:motion:0]
  tests/test_generation_canvas_post_video_checks.py::test_post_check_sends_audio_free_video_and_validates_evidence_ranges[qwen3.8-omni-flash-prompt:motion:0]
  tests/test_generation_canvas_post_video_checks.py::test_post_check_sends_audio_free_video_and_validates_evidence_ranges[qwen3-vl-plus-change]
* tests/test_generation_canvas_product_reassessment.py::test_product_reassessment_keeps_fixed_evidence
* tests/test_generation_canvas_result_connections.py::test_expanding_retained_result_scope_rechecks_model_capability[only-initial0-reduced0-expanded0]
  tests/test_generation_canvas_result_connections.py::test_expanding_retained_result_scope_rechecks_model_capability[except-initial1-reduced1-expanded1]
* tests/test_generation_canvas_scene_objects.py::test_scene_reference_tracks_selection_and_keeps_story_identity
  tests/test_generation_canvas_scene_objects.py::test_dynamic_image_run_freezes_actual_file_after_selection_is_cleared[image-0]
  tests/test_generation_canvas_scene_objects.py::test_dynamic_image_run_freezes_actual_file_after_selection_is_cleared[image-2]
  tests/test_generation_canvas_scene_objects.py::test_dynamic_image_run_freezes_actual_file_after_selection_is_cleared[video-0]
  tests/test_generation_canvas_scene_objects.py::test_dynamic_image_run_freezes_actual_file_after_selection_is_cleared[video-2]
  tests/test_generation_canvas_scene_objects.py::test_scene_reference_publishes_stable_angle_positions
  tests/test_generation_canvas_scene_objects.py::test_multiple_dynamic_views_keep_one_story_object_and_missing_view_blocks
* tests/test_lab_chat_revision_api.py::test_lab_model_receives_original_or_bounded_analysis[False-False-app-handler-file]
* tests/test_lab_chat_revision_api.py::test_lab_model_receives_original_or_bounded_analysis[True-False-app-handler-file]
* tests/test_lab_chat_revision_api.py::test_lab_model_receives_original_or_bounded_analysis[True-True-app-handler-file]
* tests/test_lab_generation_tasks_api.py::test_lab_submission_history_recovers_media_inputs[image-gpt-image-1-media0-operation0-True]
* tests/test_lab_generation_tasks_api.py::test_lab_submission_history_recovers_media_inputs[video-viduq2-media1-operation1-True]
* tests/test_prompt_defaults.py::test_seeded_template_reaches_image_provider[sqlite]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[archived]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[address]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[account]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[cancel]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[cancel_denied]
* tests/test_remote_media_task_events.py::test_remote_media_task_recovery_reports_committed_facts[unknown]
* tests/test_studio_api_responses.py::test_create_chapter_missing_project_returns_api_response
```
