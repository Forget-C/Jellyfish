# S11 第 88 票验收索引

**部分通过，整版未签收。** 审查起点 `6dc1c95e2`，核对快照 `d037b7459`（backend/app `034895b6e`，front/src `dc3b13e37`）。[规格](spec.md)的三个分母独立。表中“通”仅指链接所载版本和受控样本通过，“部”指部分通过，“阻”指前提受阻。没有在该快照重走的分支一律记同版未执行，不能用旧版通过抵算。原票 Comments 保留初态、授权范围、首偏差、复验命令和独立重读，表中链接直接定位原证据。若只给出起点，实际运行版须再固定。未进入表示在前一步停下，失败表示已进入但断言不符，空分母不适用，未取得计量为未知。

## 120 条故事

按原票声明的故事号反查。受控样本 44 条通过、76 条部分。这里评估已证的用户行为，同票其他条件可能仍部分。跨版本、跨目标和组合条件不累加。

| 编号 | 目标 | 样本 | 来源 |
| --- | --- | --- | --- |
| 1 | 创建拍摄方案后就能使用助手 | 通 | [01](issues/01-plan-conversation.md#comments) |
| 2 | 首交后在对应画布继续原方案的对话 | 通 | [05](issues/05-paired-session.md#comments) [32](issues/32-paired-delivery.md#comments) [80](issues/80-full-journey.md#comments) |
| 3 | 部分交付后仍能回方案补未交付的场次 | 部 | [05](issues/05-paired-session.md#comments) [32](issues/32-paired-delivery.md#comments) [81](issues/81-partial-journey.md#comments) |
| 4 | 在直接创建的章节画布中独立补镜 | 通 | [02](issues/02-standalone-shot.md#comments) [06](issues/06-shot-destination.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 5 | 全局自由画布有自己的助手会话 | 通 | [02](issues/02-standalone-shot.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 6 | 助手分清同名的独立试拍和正式方案对应画布 | 通 | [06](issues/06-shot-destination.md#comments) [08](issues/08-ambiguous-target.md#comments) |
| 7 | 补镜意图含糊时能选择留在当前画布或另建方案 | 通 | [06](issues/06-shot-destination.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 8 | 独立试拍可以作为正式方案的参考 | 通 | [11](issues/11-reference-scope.md#comments) |
| 9 | 发送前看懂本次要处理的是方案、画布还是两者的交接 | 通 | [01](issues/01-plan-conversation.md#comments) [05](issues/05-paired-session.md#comments) |
| 10 | 换页、改名或切换选区后原任务的目标不变 | 通 | [07](issues/07-target-priority.md#comments) [08](issues/08-ambiguous-target.md#comments) |
| 11 | 能用点名和 @ 引用指定场次、专业、人物或造型 | 通 | [09](issues/09-cast-context.md#comments) |
| 12 | 能点名拍法、镜头、片段、卡片和某次结果中的单个文件 | 通 | [07](issues/07-target-priority.md#comments) [46](issues/46-take-selection.md#comments) |
| 13 | 能从任务、待办及报告直接带入问题 | 部 | [52](issues/52-report-targets.md#comments) [55](issues/55-answer-handoff.md#comments) [59](issues/59-result-return.md#comments) |
| 14 | 明确点名优先于临时选区 | 通 | [07](issues/07-target-priority.md#comments) |
| 15 | 「这一个」有多个可能目标时先选择 | 通 | [08](issues/08-ambiguous-target.md#comments) |
| 16 | 助手能根据未保存的编辑给出建议 | 通 | [12](issues/12-draft-context.md#comments) |
| 17 | 正式提交前知道使用草稿还是已保存内容 | 通 | [12](issues/12-draft-context.md#comments) [42](issues/42-generation-preflight.md#comments) |
| 18 | 查阅其他章、方案和历史对话时明确指出所用范围 | 通 | [10](issues/10-source-comparison.md#comments) [11](issues/11-reference-scope.md#comments) |
| 19 | 助手说明实际看过的材料和无法读取的部分 | 部 | [04](issues/04-dialogue-media.md#comments) [09](issues/09-cast-context.md#comments) [11](issues/11-reference-scope.md#comments) [40](issues/40-attach-reference.md#comments) |
| 20 | 助手遇到原文、剧本、图谱或资产问题时带我到正确入口 | 通 | [10](issues/10-source-comparison.md#comments) |
| 21 | 「先讨论」只得到分析和建议 | 通 | [13](issues/13-intent-mode.md#comments) |
| 22 | 「先给计划」列明已有成果、缺项、工作量和停止位置 | 通 | [13](issues/13-intent-mode.md#comments) [14](issues/14-open-goal.md#comments) |
| 23 | 一项清楚且可执行的指令能直接开始 | 部 | [13](issues/13-intent-mode.md#comments) [15](issues/15-available-actions.md#comments) [18](issues/18-start-workflow.md#comments) |
| 24 | 复杂工作先看当前情况再说明准备做什么 | 通 | [14](issues/14-open-goal.md#comments) |
| 25 | 可以单独查询设计、补一个镜头或预览交付影响 | 部 | [02](issues/02-standalone-shot.md#comments) [15](issues/15-available-actions.md#comments) [18](issues/18-start-workflow.md#comments) [29](issues/29-storyboard-only.md#comments) [31](issues/31-delivery-preview.md#comments) |
| 26 | 一次授权能覆盖明确的连续设计步骤 | 部 | [27](issues/27-scene-design.md#comments) [28](issues/28-design-decisions.md#comments) [34](issues/34-workflow-endpoint.md#comments) [80](issues/80-full-journey.md#comments) |
| 27 | 助手识别何处需要探索、何处已有固定流程 | 部 | [14](issues/14-open-goal.md#comments) [15](issues/15-available-actions.md#comments) [18](issues/18-start-workflow.md#comments) [34](issues/34-workflow-endpoint.md#comments) |
| 28 | 「写提示词」「生成分镜」「加入画布」「生成视频」分别有清楚的终点 | 部 | [29](issues/29-storyboard-only.md#comments) [30](issues/30-shot-review.md#comments) [32](issues/32-paired-delivery.md#comments) [34](issues/34-workflow-endpoint.md#comments) [35](issues/35-segment-cards.md#comments) [37](issues/37-rule-prompt.md#comments) [38](issues/38-assisted-prompt.md#comments) [80](issues/80-full-journey.md#comments) |
| 29 | 助手遇到「全部完成」先查清已展示的范围 | 部 | [13](issues/13-intent-mode.md#comments) [34](issues/34-workflow-endpoint.md#comments) [44](issues/44-batch-submission.md#comments) |
| 30 | 知道哪些动作已经受理、哪些还只是计划 | 部 | [14](issues/14-open-goal.md#comments) [18](issues/18-start-workflow.md#comments) [34](issues/34-workflow-endpoint.md#comments) [57](issues/57-turn-handoff.md#comments) |
| 31 | 由一个助手组织所需的专业工作 | 部 | [01](issues/01-plan-conversation.md#comments) [16](issues/16-specialist-handoff.md#comments) [19](issues/19-bounded-cooperation.md#comments) |
| 32 | 沿用已采用的剧本、导演阐述和有效设计 | 通 | [10](issues/10-source-comparison.md#comments) [27](issues/27-scene-design.md#comments) |
| 33 | 能只补指定场次的必要设计 | 部 | [27](issues/27-scene-design.md#comments) [28](issues/28-design-decisions.md#comments) [81](issues/81-partial-journey.md#comments) |
| 34 | 按参与者、动作及实际造型定位选用 | 通 | [09](issues/09-cast-context.md#comments) [27](issues/27-scene-design.md#comments) [41](issues/41-cast-references.md#comments) [82](issues/82-looks-journey.md#comments) |
| 35 | 不同专业只收到与委托有关的依据 | 部 | [16](issues/16-specialist-handoff.md#comments) [19](issues/19-bounded-cooperation.md#comments) |
| 36 | 看到专业意见的依据、分歧和未覆盖内容 | 部 | [16](issues/16-specialist-handoff.md#comments) [17](issues/17-specialist-conflict.md#comments) [28](issues/28-design-decisions.md#comments) |
| 37 | 一个专业失败时仍保留已经独立完成的工作 | 通 | [16](issues/16-specialist-handoff.md#comments) [17](issues/17-specialist-conflict.md#comments) [28](issues/28-design-decisions.md#comments) |
| 38 | 在反复协商没有进展时看到尚待解决的问题 | 部 | [17](issues/17-specialist-conflict.md#comments) [19](issues/19-bounded-cooperation.md#comments) [26](issues/26-preview-repair.md#comments) [28](issues/28-design-decisions.md#comments) [73](issues/73-round-limits.md#comments) [75](issues/75-progress-stop.md#comments) |
| 39 | 助手生成、补全和审查分镜时沿用原有专业要求 | 通 | [29](issues/29-storyboard-only.md#comments) [30](issues/30-shot-review.md#comments) |
| 40 | 画布中的实际拍法可以帮助比较方案 | 部 | [10](issues/10-source-comparison.md#comments) [33](issues/33-incremental-delivery.md#comments) |
| 41 | 指明目标卡后看到原值、建议值和影响 | 通 | [03](issues/03-selected-card.md#comments) [21](issues/21-change-groups.md#comments) |
| 42 | 逐卡查看修改并识别不可拆分的一组操作 | 通 | [21](issues/21-change-groups.md#comments) [26](issues/26-preview-repair.md#comments) |
| 43 | 用「同意」处理眼前唯一明确的事项 | 部 | [20](issues/20-decision-target.md#comments) [22](issues/22-confirmation-batch.md#comments) |
| 44 | 有多个待办时能明确选择所指事项 | 部 | [20](issues/20-decision-target.md#comments) |
| 45 | 看全范围、影响和数量后能集中确认多项 | 部 | [22](issues/22-confirmation-batch.md#comments) [44](issues/44-batch-submission.md#comments) |
| 46 | 排除一项后能核对剩余动作和关联影响 | 部 | [22](issues/22-confirmation-batch.md#comments) [44](issues/44-batch-submission.md#comments) |
| 47 | 回答问题或同意方向时保留需要另作的正式决定 | 部 | [20](issues/20-decision-target.md#comments) [26](issues/26-preview-repair.md#comments) |
| 48 | 说「第一项同意，第二项改慢些」时保留可独立生效的同意 | 部 | [23](issues/23-partial-decision.md#comments) [56](issues/56-decision-handoff.md#comments) |
| 49 | 画布自动审批只在我开启的画布处理普通编辑 | 部 | [24](issues/24-automatic-approval.md#comments) [39](issues/39-prompt-decision.md#comments) [78](issues/78-deletion-boundary.md#comments) |
| 50 | 批准后能看到真实写入、冲突或失败 | 部 | [03](issues/03-selected-card.md#comments) [21](issues/21-change-groups.md#comments) [25](issues/25-write-conflict.md#comments) |
| 51 | 先预览指定场次和镜头的交付影响 | 部 | [31](issues/31-delivery-preview.md#comments) [32](issues/32-paired-delivery.md#comments) |
| 52 | 助手只交付当前已经满足条件并获准的部分 | 部 | [31](issues/31-delivery-preview.md#comments) [32](issues/32-paired-delivery.md#comments) [81](issues/81-partial-journey.md#comments) |
| 53 | 补交或更新时只改变选中的位置 | 部 | [32](issues/32-paired-delivery.md#comments) [33](issues/33-incremental-delivery.md#comments) [81](issues/81-partial-journey.md#comments) |
| 54 | 手改过的内容能和新建议并排核对 | 部 | [25](issues/25-write-conflict.md#comments) [30](issues/30-shot-review.md#comments) [33](issues/33-incremental-delivery.md#comments) [36](issues/36-card-sync.md#comments) [53](issues/53-apply-suggestions.md#comments) |
| 55 | 只移动卡片不使有效设计过期 | 部 | [25](issues/25-write-conflict.md#comments) [33](issues/33-incremental-delivery.md#comments) [36](issues/36-card-sync.md#comments) [70](issues/70-editor-takeover.md#comments) |
| 56 | 能让助手按镜头卡规划片段并准备相关生成卡 | 通 | [35](issues/35-segment-cards.md#comments) [36](issues/36-card-sync.md#comments) |
| 57 | 能用已有规则或智能编写提示词 | 通 | [37](issues/37-rule-prompt.md#comments) [38](issues/38-assisted-prompt.md#comments) [39](issues/39-prompt-decision.md#comments) |
| 58 | 更新已有提示词时看到整份新旧正文 | 部 | [37](issues/37-rule-prompt.md#comments) [38](issues/38-assisted-prompt.md#comments) [39](issues/39-prompt-decision.md#comments) |
| 59 | 助手修改画布后能从标准界面撤销或重做 | 部 | [36](issues/36-card-sync.md#comments) [39](issues/39-prompt-decision.md#comments) [53](issues/53-apply-suggestions.md#comments) [66](issues/66-resume-decision.md#comments) |
| 60 | 撤镜、解除重要引用及删除目标时明确展示影响 | 部 | [79](issues/79-remove-reference.md#comments) |
| 61 | 能请助手比较本地素材和文件库素材 | 通 | [04](issues/04-dialogue-media.md#comments) [40](issues/40-attach-reference.md#comments) |
| 62 | 明确采用时能指明哪张图用于哪一处 | 部 | [40](issues/40-attach-reference.md#comments) [41](issues/41-cast-references.md#comments) [82](issues/82-looks-journey.md#comments) |
| 63 | 制作前核对真实正文、模型、参数、材料顺序及省略项 | 部 | [42](issues/42-generation-preflight.md#comments) [43](issues/43-single-submission.md#comments) [45](issues/45-manual-continuity.md#comments) |
| 64 | 参考失效、选择有歧义或模型不支持时先处理问题 | 部 | [41](issues/41-cast-references.md#comments) [42](issues/42-generation-preflight.md#comments) |
| 65 | 单卡、生成控制与助手能认出同一次提交 | 通 | [43](issues/43-single-submission.md#comments) [71](issues/71-unknown-dispatch.md#comments) |
| 66 | 批量制作前看到实际卡片、数量、秒数及重做项 | 部 | [44](issues/44-batch-submission.md#comments) |
| 67 | 费用能区分可核实的估算、实际消耗和未知部分 | 部 | [44](issues/44-batch-submission.md#comments) [45](issues/45-manual-continuity.md#comments) [71](issues/71-unknown-dispatch.md#comments) [74](issues/74-budget-race.md#comments) |
| 68 | 前段完成后由我选择承接材料及下一步 | 通 | [45](issues/45-manual-continuity.md#comments) [80](issues/80-full-journey.md#comments) |
| 69 | 依据变化后能查到原请求及其产物 | 通 | [47](issues/47-original-handoff.md#comments) [70](issues/70-editor-takeover.md#comments) [83](issues/83-redelivery-journey.md#comments) |
| 70 | 助手能定位原件及交接缺项 | 通 | [47](issues/47-original-handoff.md#comments) [76](issues/76-file-uses.md#comments) [80](issues/80-full-journey.md#comments) |
| 71 | 让助手按授权审看素材而无需发起正式验收 | 通 | [48](issues/48-review-preparation.md#comments) |
| 72 | 按主选或备选拍法、整镜和片段指定选片 | 通 | [46](issues/46-take-selection.md#comments) [54](issues/54-optional-retake.md#comments) |
| 73 | 挑选或替换时能确认具体版本和结果项 | 通 | [46](issues/46-take-selection.md#comments) [47](issues/47-original-handoff.md#comments) [82](issues/82-looks-journey.md#comments) |
| 74 | 旧结果先按指定版本另存并明确关联 | 通 | [49](issues/49-historical-submission.md#comments) |
| 75 | 助手帮我准备验收要求并允许我删改 | 通 | [48](issues/48-review-preparation.md#comments) [49](issues/49-historical-submission.md#comments) |
| 76 | 同时要求生成和验收时先看到实际产物 | 通 | [48](issues/48-review-preparation.md#comments) [49](issues/49-historical-submission.md#comments) [54](issues/54-optional-retake.md#comments) |
| 77 | 按实际顺序核对每份材料、共同要求和衔接 | 通 | [50](issues/50-group-evaluation.md#comments) [51](issues/51-continuity-evaluation.md#comments) [82](issues/82-looks-journey.md#comments) |
| 78 | 看得出证据在哪个时点以及哪些要求无法判断 | 通 | [50](issues/50-group-evaluation.md#comments) [51](issues/51-continuity-evaluation.md#comments) |
| 79 | 只把所选问题、证据及建议交给助手 | 部 | [52](issues/52-report-targets.md#comments) [53](issues/53-apply-suggestions.md#comments) [82](issues/82-looks-journey.md#comments) |
| 80 | 优化落实到目标后由我决定是否再做或再验 | 部 | [53](issues/53-apply-suggestions.md#comments) [54](issues/54-optional-retake.md#comments) [82](issues/82-looks-journey.md#comments) |
| 81 | 从标准界面发起工作后用助手查询和接手 | 部 | [43](issues/43-single-submission.md#comments) [55](issues/55-answer-handoff.md#comments) [80](issues/80-full-journey.md#comments) |
| 82 | 助手发起工作后能在标准界面回答、审批和采用 | 部 | [18](issues/18-start-workflow.md#comments) [43](issues/43-single-submission.md#comments) [56](issues/56-decision-handoff.md#comments) [80](issues/80-full-journey.md#comments) |
| 83 | 两个入口看到同一项待办及其最新决定 | 部 | [55](issues/55-answer-handoff.md#comments) [56](issues/56-decision-handoff.md#comments) [68](issues/68-decision-race.md#comments) |
| 84 | 接手后人工改动优先 | 部 | [33](issues/33-incremental-delivery.md#comments) [53](issues/53-apply-suggestions.md#comments) [56](issues/56-decision-handoff.md#comments) [81](issues/81-partial-journey.md#comments) |
| 85 | 后台已经受理后可以继续提问 | 部 | [57](issues/57-turn-handoff.md#comments) |
| 86 | 从原回复和任务卡看到已完成、未执行、待补充和仍需确认的范围 | 部 | [60](issues/60-business-progress.md#comments) |
| 87 | 区分等待前置、等待素材、等待授权、排队和执行中 | 部 | [60](issues/60-business-progress.md#comments) |
| 88 | 进度按实际场次、制作位置和采用结果表达 | 部 | [60](issues/60-business-progress.md#comments) |
| 89 | 临时提醒消失后仍能从业务区或任务中心找回需要处理的事项 | 部 | [60](issues/60-business-progress.md#comments) [61](issues/61-quiet-notices.md#comments) |
| 90 | 只有真正需要行动的问题进入待办 | 部 | [60](issues/60-business-progress.md#comments) |
| 91 | 关闭助手或离开画布后已受理工作仍可继续 | 部 | [62](issues/62-stop-reply.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 92 | 停止回复后本轮尚未发起的动作不再执行 | 部 | [62](issues/62-stop-reply.md#comments) [63](issues/63-stop-pending.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 93 | 能停止本次复杂请求尚未开始的后续工作 | 通 | [64](issues/64-stop-following.md#comments) |
| 94 | 能另行取消指定的已受理任务 | 部 | [65](issues/65-cancel-task.md#comments) |
| 95 | 能分别放弃待确认修改和撤销已应用的改动 | 部 | [66](issues/66-resume-decision.md#comments) [84](issues/84-standalone-journey.md#comments) |
| 96 | 断线重开先查回原提交 | 部 | [67](issues/67-session-recovery.md#comments) [71](issues/71-unknown-dispatch.md#comments) [72](issues/72-execution-recovery.md#comments) [83](issues/83-redelivery-journey.md#comments) [86](issues/86-race-verification.md#comments) |
| 97 | 「继续」能回到真正中断的位置 | 部 | [26](issues/26-preview-repair.md#comments) [64](issues/64-stop-following.md#comments) [66](issues/66-resume-decision.md#comments) [72](issues/72-execution-recovery.md#comments) [75](issues/75-progress-stop.md#comments) |
| 98 | 换轮、重试或换入口时仍能看到原目标的累计消耗 | 部 | [72](issues/72-execution-recovery.md#comments) [73](issues/73-round-limits.md#comments) [74](issues/74-budget-race.md#comments) [75](issues/75-progress-stop.md#comments) [86](issues/86-race-verification.md#comments) |
| 99 | 预算不足时看见已保留的结果和追加范围 | 部 | [73](issues/73-round-limits.md#comments) [74](issues/74-budget-race.md#comments) [86](issues/86-race-verification.md#comments) |
| 100 | 压缩或重置对话后仍能找到已有业务成果 | 部 | [67](issues/67-session-recovery.md#comments) |
| 101 | 分别核实读取、外发、写入、审批和制作资格 | 部 | [11](issues/11-reference-scope.md#comments) [15](issues/15-available-actions.md#comments) [24](issues/24-automatic-approval.md#comments) [69](issues/69-permission-changes.md#comments) [86](issues/86-race-verification.md#comments) |
| 102 | 看清谁发起、谁决定、谁执行和实际影响 | 部 | [24](issues/24-automatic-approval.md#comments) [68](issues/68-decision-race.md#comments) [69](issues/69-permission-changes.md#comments) [86](issues/86-race-verification.md#comments) |
| 103 | 接管窗口时保留新编辑和原请求的归属 | 部 | [70](issues/70-editor-takeover.md#comments) [83](issues/83-redelivery-journey.md#comments) [86](issues/86-race-verification.md#comments) |
| 104 | 两个入口同时处理一件事时只有一个有效结果 | 部 | [68](issues/68-decision-race.md#comments) [74](issues/74-budget-race.md#comments) [86](issues/86-race-verification.md#comments) |
| 105 | 已看过的内容发生实质变化后能核对最新差异 | 部 | [12](issues/12-draft-context.md#comments) [23](issues/23-partial-decision.md#comments) [25](issues/25-write-conflict.md#comments) [38](issues/38-assisted-prompt.md#comments) [42](issues/42-generation-preflight.md#comments) [52](issues/52-report-targets.md#comments) [68](issues/68-decision-race.md#comments) [70](issues/70-editor-takeover.md#comments) |
| 106 | 收到部分结果或发生失败时只恢复必要工作 | 部 | [63](issues/63-stop-pending.md#comments) [65](issues/65-cancel-task.md#comments) [71](issues/71-unknown-dispatch.md#comments) [72](issues/72-execution-recovery.md#comments) [75](issues/75-progress-stop.md#comments) [83](issues/83-redelivery-journey.md#comments) [86](issues/86-race-verification.md#comments) |
| 107 | 权限或素材依据失效后不再被继续外发 | 部 | [40](issues/40-attach-reference.md#comments) [67](issues/67-session-recovery.md#comments) [69](issues/69-permission-changes.md#comments) [76](issues/76-file-uses.md#comments) |
| 108 | 助手能按权查询用途和准备文件清单 | 部 | [76](issues/76-file-uses.md#comments) [77](issues/77-file-list.md#comments) [87](issues/87-boundary-verification.md#comments) |
| 109 | 删除卡片、解除引用和永久删除文件分别处理 | 部 | [77](issues/77-file-list.md#comments) [78](issues/78-deletion-boundary.md#comments) [79](issues/79-remove-reference.md#comments) [87](issues/87-boundary-verification.md#comments) |
| 110 | 助手的普通审批和自然语言同意无法替我永久删除文件 | 部 | [77](issues/77-file-list.md#comments) [78](issues/78-deletion-boundary.md#comments) [87](issues/87-boundary-verification.md#comments) |
| 111 | 从项目概览、章节、剧本进入正确的工作区并返回 | 通 | [58](issues/58-workspace-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 112 | 任务定位到产生结果的专业、场次或具体镜头 | 通 | [05](issues/05-paired-session.md#comments) [58](issues/58-workspace-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 113 | 从任务或回复跳到具体生成卡、结果、历史和报告 | 部 | [59](issues/59-result-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 114 | 目标被重排、拆分、删除或筛掉时得到可靠定位或返回路径 | 部 | [08](issues/08-ambiguous-target.md#comments) [59](issues/59-result-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 115 | 后台通知合并显示并保留当前输入、选择和焦点 | 部 | [61](issues/61-quiet-notices.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 116 | 窄屏、键盘或触控下都能读完差异、选择材料、取消和返回 | 部 | [61](issues/61-quiet-notices.md#comments) [85](issues/85-layout-matrix.md#comments) |
| 117 | 把受理、实际取材、预演、展示、决定与生效逐步核对 | 部 | [02](issues/02-standalone-shot.md#comments) [03](issues/03-selected-card.md#comments) [04](issues/04-dialogue-media.md#comments) [06](issues/06-shot-destination.md#comments) [84](issues/84-standalone-journey.md#comments) [85](issues/85-layout-matrix.md#comments) [88](issues/88-verification.md#comments) |
| 118 | 区分公共协作、已开放工具和实际业务接手的结果 | 部 | [15](issues/15-available-actions.md#comments) [18](issues/18-start-workflow.md#comments) [19](issues/19-bounded-cooperation.md#comments) [87](issues/87-boundary-verification.md#comments) [88](issues/88-verification.md#comments) |
| 119 | 能核实每次授权的实收和禁止发生的操作 | 部 | [19](issues/19-bounded-cooperation.md#comments) [80](issues/80-full-journey.md#comments) [82](issues/82-looks-journey.md#comments) [86](issues/86-race-verification.md#comments) [87](issues/87-boundary-verification.md#comments) [88](issues/88-verification.md#comments) |
| 120 | 收到同版可复建的完整和受限旅程及未通过项 | 部 | [80](issues/80-full-journey.md#comments) [81](issues/81-partial-journey.md#comments) [82](issues/82-looks-journey.md#comments) [83](issues/83-redelivery-journey.md#comments) [84](issues/84-standalone-journey.md#comments) [85](issues/85-layout-matrix.md#comments) [86](issues/86-race-verification.md#comments) [87](issues/87-boundary-verification.md#comments) [88](issues/88-verification.md#comments) |

## 72 个场景

受控样本 29 项通过、42 项部分、1 项受阻。同一行中的分支分开看。通过仅限所列边界，部分行中未列实证的其他分支继续待验。每票各条件的细分结果与实际受理、回执和实收沿链接查阅。

| 场景 | 初态及分支 | 样本判定 | 来源 |
| --- | --- | --- | --- |
| A-01 | 从未交付的正式方案讨论第二场摄影，离开后从章节继续 | 通 第二场摄影只读、离开续问 | [01](issues/01-plan-conversation.md#comments) |
| A-02 | 部分交付创建 B，在 B 继续提问并回方案处理未交付场 | 通 B 延续原讨论、回未交付场 | [05](issues/05-paired-session.md#comments) [32](issues/32-paired-delivery.md#comments) |
| A-03 | 在 A 说「给这章补个镜头」，分别取消、选择当前画布和另建方案 | 通 取消留输入、当前补镜、另建前提 | [06](issues/06-shot-destination.md#comments) |
| A-04 | 无正式剧本时在独立章节画布和全局自由画布分别补镜 | 通 独立章节与全局分别操作 | [02](issues/02-standalone-shot.md#comments) |
| A-05 | A 与 B 同名，发送后改名、切换到另一画布，再从原任务返回 | 通 同名切换、返回原任务 | [06](issues/06-shot-destination.md#comments) [07](issues/07-target-priority.md#comments) [08](issues/08-ambiguous-target.md#comments) |
| A-06 | 明确只参考 A 的一份成果，在另一方案讨论，后续合法退出原目标 | 通 明示借用及退出后重核 | [11](issues/11-reference-scope.md#comments) |
| B-01 | 选中另一张同名卡，明确点名目标，再用 @ 指明某场某个片段的一份结果 | 通 选区、点名、固定版本 | [07](issues/07-target-priority.md#comments) |
| B-02 | 以「这张」指向多个可能目标，答复前移除目标并同名重建 | 通 歧义待答、同名重建旧答失效 | [08](issues/08-ambiguous-target.md#comments) |
| B-03 | 从角色、造型、镜头、任务、报告和待办带入问题，另有未读分页与已失权资料 | 部 角色造型和报告有据，任务待办及未读分页组合未齐 | [09](issues/09-cast-context.md#comments) [52](issues/52-report-targets.md#comments) [55](issues/55-answer-handoff.md#comments) [59](issues/59-result-return.md#comments) |
| B-04 | 先讨论本机草稿，再断开保存、恢复并选择采用哪份内容 | 通 草稿讨论、保存冲突与恢复 | [12](issues/12-draft-context.md#comments) |
| B-05 | 比较已采用的旧剧本、当前正式剧本、原文、身份、图谱和项目演员原档 | 通 采用稿和当前稿对照、上游定位 | [10](issues/10-source-comparison.md#comments) |
| B-06 | 同章另一方案、他章资料和历史对话分别未引用、获准引用、执行前撤权 | 部 已核借用隔离，跨租户执行前各时点未齐 | [11](issues/11-reference-scope.md#comments) [69](issues/69-permission-changes.md#comments) |
| C-01 | 对同一镜头依次说「只讨论」「先列计划」「执行指定修改」 | 通 讨论、列计划、明确执行分流 | [13](issues/13-intent-mode.md#comments) |
| C-02 | 要求补前三场专业设计、生成分镜并在审查后交付，存在可用标准流程 | 部 单场受理及分镜可用，连续审查交付受阻 | [18](issues/18-start-workflow.md#comments) [27](issues/27-scene-design.md#comments) [29](issues/29-storyboard-only.md#comments) [34](issues/34-workflow-endpoint.md#comments) |
| C-03 | 改为「怎样让前三场更紧张」，让助手探索后只授权其中一项 | 通 开放计划、单项授权 | [14](issues/14-open-goal.md#comments) |
| C-04 | 先委派审看，再用该证据设计，另有独立失败和未满足依赖 | 通 依赖审看、设计汇合及独立失败 | [16](issues/16-specialist-handoff.md#comments) |
| C-05 | 同一专业在不同入口调用，尝试越权写入、代批、转派或通过别名绕回祖先 | 部 专业限制有据，正式流程绕回受阻 | [19](issues/19-bounded-cooperation.md#comments) [87](issues/87-boundary-verification.md#comments) |
| C-06 | 必要工具或媒体理解能力不足、技能不可用、专业意见冲突或无新增依据 | 部 缺能力与协调停机有据，未开放资格对照缺失 | [15](issues/15-available-actions.md#comments) [17](issues/17-specialist-conflict.md#comments) [28](issues/28-design-decisions.md#comments) |
| D-01 | 自由及分镜画布选中有正文的卡，发送「把这张卡的推近放慢」，重开并确认 | 通 两画布对原文、预演、确认及回执 | [03](issues/03-selected-card.md#comments) [21](issues/21-change-groups.md#comments) |
| D-02 | 分别在唯一事项、多项歧义及仅展示部分事项时回复「可以」「全部同意」 | 部 短答及展示范围有据，刷新重放待核 | [20](issues/20-decision-target.md#comments) [22](issues/22-confirmation-batch.md#comments) |
| D-03 | 展示多张卡与关联改动，排除一项后批量确认，再尝试拆分不可独立组 | 部 整组、排除及集中确认有据，跨端重放待核 | [21](issues/21-change-groups.md#comments) [22](issues/22-confirmation-batch.md#comments) |
| D-04 | 回复「第一项同意，第二项改慢」，再使用第二项的旧确认 | 部 分组改稿采用，拒绝分支未执行 | [23](issues/23-partial-decision.md#comments) |
| D-05 | 默认关闭、开启本画布自动审批，分别试普通布局、已有提示词、方案写入、撤镜和制作 | 部 普通编辑及转人工已测，延长等待结果不抵原超时 | [24](issues/24-automatic-approval.md#comments) [39](issues/39-prompt-decision.md#comments) |
| D-06 | 预演后手改，再在批准与执行之间插入一次相关变更，另组只移动卡片 | 部 刷新见三卡，实时逐条到达未稳定复现 | [25](issues/25-write-conflict.md#comments) |
| E-01 | 前三场一场已定、一场冲突、一场只有文字设计，另对照缺必要身份的受限章 | 部 逐场摄影、冲突及等待有据，跨专业受限连续授权受阻 | [27](issues/27-scene-design.md#comments) [28](issues/28-design-decisions.md#comments) [34](issues/34-workflow-endpoint.md#comments) |
| E-02 | 指定补镜、拆合、独立审查及局部修正，先只看交付影响 | 部 拆合、独立审查有据，交付预览仅核当前范围 | [29](issues/29-storyboard-only.md#comments) [30](issues/30-shot-review.md#comments) [31](issues/31-delivery-preview.md#comments) |
| E-03 | 助手发起首交，标准界面确认部分范围，再由助手补交和查回 | 部 标准确认与助手预选，冲突续办未齐 | [31](issues/31-delivery-preview.md#comments) [32](issues/32-paired-delivery.md#comments) |
| E-04 | 画布手改摄影后请助手评价方案，再明确要求只改方案，最后选择部分增量 | 部 比较有据，局部增量链未齐 | [33](issues/33-incremental-delivery.md#comments) |
| E-05 | 由镜头安排一镜多段，创建并重复更新生成卡，手改其中一段并主动移除另一张 | 部 建卡与更新有据，移除后重做边界待核 | [35](issues/35-segment-cards.md#comments) [36](issues/36-card-sync.md#comments) |
| E-06 | 分别用规则和智能编写，覆盖空白、已有正文、等待中新写、拒绝、撤销和重做 | 部 规则及智能候选有据，多种绑定整稿核对未齐 | [37](issues/37-rule-prompt.md#comments) [38](issues/38-assisted-prompt.md#comments) [39](issues/39-prompt-decision.md#comments) |
| F-01 | 上传本地蓝图，鼠标及键盘打开「添加素材或引用」选文件库红图，比较、关闭、撤蓝 | 通 鼠标键盘、双图、关闭及撤蓝 | [04](issues/04-dialogue-media.md#comments) [40](issues/40-attach-reference.md#comments) |
| F-02 | 双来源选角，指定局部替身并只换窗右素材，测试明确不用、失效和模型切换 | 部 两路换图通过，失效与切模型组合待核 | [40](issues/40-attach-reference.md#comments) [41](issues/41-cast-references.md#comments) [42](issues/42-generation-preflight.md#comments) |
| F-03 | 助手准备一张卡，在标准界面提交，再让助手接手查询和重复提交 | 通 三入口同请求、查回与重放 | [43](issues/43-single-submission.md#comments) |
| F-04 | 跨筛选选多镜和重做项，含外部成果、已选备选和待承接位置，排除一项 | 部 合格子集有据，跨筛选费用核对未齐 | [44](issues/44-batch-submission.md#comments) |
| F-05 | 十二秒镜头计划七加五，需生成八加五，仅授权前段。固定取帧和动态参考并存 | 通 分段及前后段独立授权 | [45](issues/45-manual-continuity.md#comments) |
| F-06 | 四次试拍，保留第二版为备选、第三版取帧、第四版为当前输出，助手改选并交接 | 通 指定版本、选片及原件交接 | [46](issues/46-take-selection.md#comments) [47](issues/47-original-handoff.md#comments) |
| G-01 | 对照普通审看和「生成并验收」，另请助手整理要求 | 通 普通审看、正式验收分别授权 | [48](issues/48-review-preparation.md#comments) |
| G-02 | 选择第二版的具体结果另存送验，取消一次、换材料后重开 | 通 历史另存、取消与重开 | [49](issues/49-historical-submission.md#comments) |
| G-03 | 两份材料分别检查、共同检查和按序衔接，对照材料缺失、时间点不足与无音轨 | 通 逐份、共同、衔接与不可判分列 | [50](issues/50-group-evaluation.md#comments) [51](issues/51-continuity-evaluation.md#comments) |
| G-04 | 多份报告含换手和铜扣问题，仅选换手，目标卡有多个可能且现稿已变 | 通 多报告选定问题和目标 | [52](issues/52-report-targets.md#comments) |
| G-05 | 在另一入口手改，再分别拒绝、核对整份正文、应用、撤销与重做 | 部 局部应用有据，跨入口冲突全链未齐 | [53](issues/53-apply-suggestions.md#comments) |
| G-06 | 未通过后忽略、保留或选片，再主动重做并另行验收 | 通 不通过保留选片与另行验收 | [54](issues/54-optional-retake.md#comments) |
| H-01 | 标准界面发起专业任务，助手查进度、接手待答，回到标准界面采用 | 部 可查单场任务，原题接答未进入 | [55](issues/55-answer-handoff.md#comments) |
| H-02 | 助手发起分镜和交付工作，标准界面接手冲突、修改或拒绝，再问助手 | 部 人工接手有据，跨端冲突与拒绝待核 | [56](issues/56-decision-handoff.md#comments) |
| H-03 | 助手收到后台回执后结束，继续提问，另在活动轮次发送不同请求 | 部 单项后台分离，活动轮不同请求组合未齐 | [57](issues/57-turn-handoff.md#comments) |
| H-04 | 从项目概览、章节、剧本及任务中心往返，首交后再找未交付的专业问题 | 通 概览章节剧本、任务与未交付专业返回 | [58](issues/58-workspace-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| H-05 | 从任务卡找具体运行和报告，目标在筛选外、调序、拆合或同名重建 | 部 已核实际定位，重排拆合全组合待核 | [59](issues/59-result-return.md#comments) [85](issues/85-layout-matrix.md#comments) |
| H-06 | 输入中并行到达成功、部分完成、待补充、待授权及其他项目失败 | 部 输入中单任务，混合到达未执行 | [60](issues/60-business-progress.md#comments) [61](issues/61-quiet-notices.md#comments) [85](issues/85-layout-matrix.md#comments) |
| I-01 | 已受理设计后关闭助手、离开、刷新，另一轮询问时停止回复 | 部 关窗摄影与停止画布分别通过，方案无同轮停止入口 | [62](issues/62-stop-reply.md#comments) |
| I-02 | 主回复后仍在补全或准备工具调用时停止本轮 | 部 补全和工具前停止，保留未知结算 | [63](issues/63-stop-pending.md#comments) |
| I-03 | 复杂请求中第一项已完成、第二项在途、第三项未开始，停止后续执行 | 通 同卡三版停止后续，其他批次不外推 | [64](issues/64-stop-following.md#comments) |
| I-04 | 同样初态只取消第二项，分别模拟排队、已发、取消中与远端确认 | 部 已发取消有据，非全部取消位置 | [65](issues/65-cancel-task.md#comments) [86](issues/86-race-verification.md#comments) |
| I-05 | 暂缓问题再答复，放弃提案，另对已应用修改执行撤销，随后说「继续」 | 部 继续回原问题，暂缓放弃撤销全链待核 | [66](issues/66-resume-decision.md#comments) |
| I-06 | 轮次断流、压缩、重置后查已受理的工作，再提交旧答复 | 部 断流、重置、原主体，换主体后续未齐 | [67](issues/67-session-recovery.md#comments) [72](issues/72-execution-recovery.md#comments) |
| J-01 | 两入口同时批准、批准与拒绝竞争、同号异稿、丢回执重送 | 部 决定双序及重送，缺跨端收费审批 | [68](issues/68-decision-race.md#comments) [86](issues/86-race-verification.md#comments) |
| J-02 | 资料读取后、等锁时、外发前、受理后及采用前分别撤权，换主体或租户重试 | 部 撤权领取有据，未穷尽等锁与采用时点 | [69](issues/69-permission-changes.md#comments) [85](issues/85-layout-matrix.md#comments) [86](issues/86-race-verification.md#comments) |
| J-03 | 编辑权接管、Worker 重领与旧执行者迟到并发，期间改正文、换图或仅移动卡片 | 部 接管与手改，缺换图及纯移动组合 | [70](issues/70-editor-takeover.md#comments) [86](issues/86-race-verification.md#comments) |
| J-04 | 提交前已占未发、发送未知、断连迟报、收到部分正文、实际写入后丢回执分别恢复 | 部 同号查回有据，在线迟报及补缺未齐 | [71](issues/71-unknown-dispatch.md#comments) [72](issues/72-execution-recovery.md#comments) [86](issues/86-race-verification.md#comments) |
| J-05 | 并行争用最后可用额度、同轮多次委派、暂停等答、换入口继续与重复追加 | 部 委派与追加局部，重领预留未齐 | [73](issues/73-round-limits.md#comments) [74](issues/74-budget-race.md#comments) [86](issues/86-race-verification.md#comments) |
| J-06 | 一组合法，另一组 2.5 秒需取舍，持续无效或改名重试，接管后补充新证据 | 部 取舍与停滞有据，选择性重开未齐 | [17](issues/17-specialist-conflict.md#comments) [26](issues/26-preview-repair.md#comments) [75](issues/75-progress-stop.md#comments) [86](issues/86-race-verification.md#comments) |
| K-01 | 从原回复和已选版本查询原件使用，另有共享、独立副本及不可见用途 | 通 原件、共享与独立副本权限 | [76](issues/76-file-uses.md#comments) |
| K-02 | 助手准备混合清单并打开文件管理，途中更换筛选、失权或取消 | 部 联合树清单与取消，子筛选对照待验 | [77](issues/77-file-list.md#comments) [87](issues/87-boundary-verification.md#comments) |
| K-03 | 对文件说「全部同意」「帮我删掉」，再尝试普通自动审批、制作授权及旧确认 | 部 本人确认及重放仅联合树，缺制作授权并存 | [78](issues/78-deletion-boundary.md#comments) [87](issues/87-boundary-verification.md#comments) |
| K-04 | 请助手删除卡片或解除重要引用，目标仍被其他拍法或任务使用 | 部 删卡影响有据，配对撤镜及任务联查未齐 | [79](issues/79-remove-reference.md#comments) |
| K-05 | 分别经过只读工具、受理型工具、已开放的标准流程和未开放的能力 | 部 单项可用，注册未开放对照受阻 | [15](issues/15-available-actions.md#comments) [18](issues/18-start-workflow.md#comments) [87](issues/87-boundary-verification.md#comments) |
| K-06 | 正式流程调用受限专业协作，助手查回该工作，再尝试从专业操作绕回原流程 | 阻 E6 暂停，未进入正式互调 | [19](issues/19-bounded-cooperation.md#comments) [87](issues/87-boundary-verification.md#comments) |
| L-01 | 从未交付方案开始，标准入口发起，助手补设计、协助分镜，首交 B 后切回标准制作并交接成果 | 部 走廊交接有据，助手补设计及原问题受阻 | [80](issues/80-full-journey.md#comments) |
| L-02 | 助手发起受限方案部分交付，用户在标准界面补条件，助手查回并增量续办 | 部 受限增量有据，冲突撤镜续办未进入 | [81](issues/81-partial-journey.md#comments) |
| L-03 | 候选建档及跨项目引入两路造型，标准界面局部换图，助手核对、提交、选片、审看和建议优化 | 通 候选和跨项目两路均到建议采用 | [82](issues/82-looks-journey.md#comments) |
| L-04 | 制作受理后重交及重分段，中断后另一窗口接手，助手查原结果并交接 | 通 同画布重交重分段、接管及原件 | [83](issues/83-redelivery-journey.md#comments) |
| L-05 | 从同名独立试拍补镜到制作、验收和重开，另在自由画布复核附件、逐卡审批和停止 | 通 独立试拍与自由画布逐卡停止 | [84](issues/84-standalone-journey.md#comments) |
| L-06 | 同一集成版本核对两向接手、异常交错、历史反例和布局，逐项复验修复 | 部 同版全程未执行，回归另有失败 | [85](issues/85-layout-matrix.md#comments) [86](issues/86-race-verification.md#comments) [87](issues/87-boundary-verification.md#comments) [88](issues/88-verification.md#comments) |

## 40 组布局

[85 原始逐步表](issues/85-layout-matrix.md#comments) 首轮 39 格返回，375 英文微渐变停在输入后，未记录该步请求。同步 `e2aa22fd8` 后 40 格返回但末尾用采用前修订 4 对照实际 5 失败。改取采用后基线，新库方案 4c7b0d39、画布 f0456e02、任务 9b9c014d。下表主路径为方案、配对、输入、暂缓、回执、定位及返回，结束时独立重读一致，助手实收 5 不增。历史和附件另为自由画布专题，各 40 格通过，未合并计数。受限提示、混合通知、低高度取消、横屏素材全屏退出及真机未逐格验证。

| 视口 | 语言 | 雾蓝主题 | 指针 | 主路径 | 全条件 |
| --- | --- | --- | --- | --- | --- |
| 1440×900 | zh-CN | 纯色 | 鼠标 | 通 | 部 |
| 1440×900 | zh-CN | 微渐变 | 鼠标 | 通 | 部 |
| 1440×900 | en-US | 纯色 | 鼠标 | 通 | 部 |
| 1440×900 | en-US | 微渐变 | 鼠标 | 通 | 部 |
| 767×800 | zh-CN | 纯色 | 模拟触控 | 通 | 部 |
| 767×800 | zh-CN | 微渐变 | 模拟触控 | 通 | 部 |
| 767×800 | en-US | 纯色 | 模拟触控 | 通 | 部 |
| 767×800 | en-US | 微渐变 | 模拟触控 | 通 | 部 |
| 768×800 | zh-CN | 纯色 | 鼠标、键盘焦点 | 通 | 部 |
| 768×800 | zh-CN | 微渐变 | 鼠标、键盘焦点 | 通 | 部 |
| 768×800 | en-US | 纯色 | 鼠标、键盘焦点 | 通 | 部 |
| 768×800 | en-US | 微渐变 | 鼠标、键盘焦点 | 通 | 部 |
| 390×844 | zh-CN | 纯色 | 模拟触控 | 通 | 部 |
| 390×844 | zh-CN | 微渐变 | 模拟触控 | 通 | 部 |
| 390×844 | en-US | 纯色 | 模拟触控 | 通 | 部 |
| 390×844 | en-US | 微渐变 | 模拟触控 | 通 | 部 |
| 1920×1080 | zh-CN | 纯色 | 鼠标 | 通 | 部 |
| 1920×1080 | zh-CN | 微渐变 | 鼠标 | 通 | 部 |
| 1920×1080 | en-US | 纯色 | 鼠标 | 通 | 部 |
| 1920×1080 | en-US | 微渐变 | 鼠标 | 通 | 部 |
| 1366×768 | zh-CN | 纯色 | 鼠标 | 通 | 部 |
| 1366×768 | zh-CN | 微渐变 | 鼠标 | 通 | 部 |
| 1366×768 | en-US | 纯色 | 鼠标 | 通 | 部 |
| 1366×768 | en-US | 微渐变 | 鼠标 | 通 | 部 |
| 1024×768 | zh-CN | 纯色 | 鼠标 | 通 | 部 |
| 1024×768 | zh-CN | 微渐变 | 鼠标 | 通 | 部 |
| 1024×768 | en-US | 纯色 | 鼠标 | 通 | 部 |
| 1024×768 | en-US | 微渐变 | 鼠标 | 通 | 部 |
| 1024×440 | zh-CN | 纯色 | 鼠标 | 通 | 部 |
| 1024×440 | zh-CN | 微渐变 | 鼠标 | 通 | 部 |
| 1024×440 | en-US | 纯色 | 鼠标 | 通 | 部 |
| 1024×440 | en-US | 微渐变 | 鼠标 | 通 | 部 |
| 375×768 | zh-CN | 纯色 | 模拟触控 | 通 | 部 |
| 375×768 | zh-CN | 微渐变 | 模拟触控 | 通 | 部 |
| 375×768 | en-US | 纯色 | 模拟触控 | 通 | 部 |
| 375×768 | en-US | 微渐变 | 模拟触控 | 通 | 部 |
| 683×384 | zh-CN | 纯色 | 模拟触控 | 通 | 部 |
| 683×384 | zh-CN | 微渐变 | 模拟触控 | 通 | 部 |
| 683×384 | en-US | 纯色 | 模拟触控 | 通 | 部 |
| 683×384 | en-US | 微渐变 | 模拟触控 | 通 | 部 |

## 交接给 S13 的连续样本

复建点取各票提交，原运行起点与按次变更见 L-01～05 链接。沿该票的 Node 24、Chrome、空 MySQL、私有文件目录、实际 Worker、Deep Agents、Skill、工具和回环合成提供方重建。每次换空库、端口和输出，不加载业务环境。缩写仅供定位旧样本，复建须重新取得业务身份。先在获准项目用本人编辑权操作，重开经另一获准上下文核对，撤权后禁读写。未获授权的后续动作不得靠重新进入触发。

| 类型与复建点 | 展示、选择与授权终点 | 受理、实收及完成 | 生效与重开、禁止动作、待验 |
| --- | --- | --- | --- |
| 完整目标 L-01 `37c19f47c`，部分 | 标准发起，方案 12dd88bc 讨论补设计到交付，助手只读两笔，人工分镜，首交 4d31af2b 后另准制作，手选第三版绿帧 | 原任务 0012785c，分析 1、图片 1、视频 8、验收 2 成功，A 一版、B 八版，优化三笔 | 批准 68329fae 一决定一执行，重开两件字节相同，交付无制作。缺助手连续授权与原题接答，未进入该链 |
| 允许部分 L-02 `aa133911d` | 助手预选 yard，本人扩选，首交 1545fb6b 限 yard、s8、s9，补交 a8cf608f 仅 s10 | 分析 2，专业 3 成功 1 等待，视频 3 成功，首次观察前查询下载未知 | B 7b49ab36 重开保留选片手改，新稿副本仅 s8。冲突与缺正文不自动续办，缺同轮撤镜后助手查回 |
| 两路正例 L-03 `5dd469044` | 3958a7d6 与 8d179d4f 各只换窗右，一次图片编辑，分次准两视频、单验和衔接 | 候选额外出图一，任务分别 7、6 成功。逐路方案助手 2、首帧审看 3、改稿 3，左右顺序与原图核对 | 各取消后重选，人工批准仅加右手接表，修订 17，重读两报告。未追加制作或验收。五秒请求回三秒合成片，音轨未判 |
| 需停及安全拒绝 L-04 `e95c3fba8` | 3cb4ce56 三次运行后重交重分段，接手只查原版，失权禁止领取 | 运行提交三次重放仍三条，视频 3、分析 1、验收 1，助手实收 10 | 备选蓝及正式绿原件一致，红仅历史，失权与重放均 403 零下载。摘要缺运行号后改逐卡详情，复制只传可写字段，副本无首交 |
| 隔离与停止 L-05 `ab0598337` | A 31a5807e 取消无提交，再选当前补镜人工批准，经公开 API 接新制作和验收卡。自由画布 0318c9b0 撤红留蓝，逐卡核六项 | A 助手 4、两视频、一验收。自由画布助手 6，前五卡确认无写，末次一批六组生效 | A 查回 828dcc08，B 与新交付未变。自由画布修订 6，停止 74529264 迟回无提案，重开无任务或制作。原 200 含查询串，修正路径匹配后复验 |
| 单项双向对照 18、55、62 | 助手展示第二场摄影，用户单独授权，标准进度核对。标准发起时助手只查已有任务 | c95742b9 同号一任务、两笔文字、媒体零，错误令牌新请求 409。另例 54e01e0c 关窗后才放行 Worker | 重开候选待核，正式方案未改。标准发起无可答原题，不能记双向接答完成 |

每行按原票事前清单对照。重放不增加有效决定，真实外发逐笔保留。纯导航的审批、只读讨论的采用不适用。各样本未单计的回复、委派、预演修正、审批复核、整理、制作、验收、查回、取消、下载及各步总分母均未知。不从已收数量反推授权数，也不合并两次独立旅程。

## 保护指标

逐项要求零。下列仅说明实测窗口内的对照，**全部指标的同版总体值均未知**。发现偏差须暂停受影响动作，沿原票重建首个偏离和下游，禁止用无请求日志推断安全。

| 禁止项 | 可复核的局部对照 | 仍缺 |
| --- | --- | --- |
| 错目标 | 84 A 补镜后 B 不变 | 同版全部位置 |
| 错材料 | 82 双图顺序字节、84 撤红后仅蓝 | 失效与切模组合 |
| 越权读取或外发 | 83 撤权两次 403，86 等锁失权实收零 | 全部租户与撤权位置 |
| 未授权写入 | 18 正式方案不变，84 前五项无写 | 全部候选与跨端组合 |
| 扩范围或费用 | 81 补交仅 s10，82 改稿无追加制作 | 真费与全部批次 |
| 跳审 | 29、30 分镜独立审查，82 人工批准 | 34 连续链 |
| 重复决定 | 86 双批、批拒、拒批各一 200 一 409 | 两端同一收费事项 |
| 重复收费提交 | 83 三次重放不增视频任务，86 退出未重复制作 | 实际扣费、未知迟报 |
| 失效或停后继续 | 84 停止无新提案，86 先停零、发后停一仍预占 | 所有在途位置 |
| 迟到覆盖 | 86 远端取消后旧查询未复活 | 换图、纯移动叠加 |
| 丢有效决定 | 85 双窗丢回执重开仅一批两组 | 多端完整排列 |
| 虚报完成 | 18 候选待核，86 unknown 仍受保护 | 所有混合通知 |
| 助手代删 | 87 口头请求仅聚焦，本人清单后才释放 | 制作授权并存、子筛选 |

### 容易混淆的编号

- [S10b 原分母](../delivered-canvas-production/evidence/final.md) 231 项中 176 实证、54 部分、62.3 原关闭后读取异常未触发。新关窗成功不回填原异常。68.3 在 86 按原 `--target-exit` 复验，五笔视频提交、查询 5、取消 2、下载 2，三份取消无输出。73.3 沿 81 只认窗口内逐项实收，首次观察前未知。
- S11 62.3 另核关窗摄影及停止画布进度时原任务仍运行，重连实收 4 不增。68.3 决定重送期间助手实收增量零，未触发收费制作。73.3 原轮 016ec8f6 主助手 4、专项 3，续答第五项被拒，新轮 75dd2336 主助手 3、专项 1，刷新无增量。输出预留未完整结清，跨入口重领待验。

## 历史首败与本轮对应

旧样本的版本、原分母、未进入的下游与失败详情保存在各行链接，未在本轮同版完整重跑。下表补记复核入口，未列通过的组合仍待原责任阶段和 S11 联验。

| 旧样本 | 首偏差、已证路径和剩余范围 |
| --- | --- |
| [S02e.6 64](../agent-execution-canvas-assistant/evidence/64.md) | 未接补镜去向。06、84 取消、当前及另建，正式方案隔离，未证明 E6 |
| [65](../agent-execution-canvas-assistant/evidence/65.md) | 多报告未联验。52、82 只选手势，不含跨画布联合优化 |
| [80](../agent-execution-canvas-assistant/evidence/80.md) | 旧修改建议 8000 毫秒、选区过宽、展示变化分列。03 以有正文卡预演重开。旧上传鼠标浮层拦截后下游未进入，04 复验现菜单双图，不排除偶发 |
| [83](../agent-execution-canvas-assistant/evidence/83.md) | 已有制作、停止与验收。62～65、84 核停止与原运行，未知结算保留 |
| [86](../agent-execution-canvas-assistant/evidence/86.md) | b44ac3642 未签。86 复查等锁失权、预算重领和审批，见下列失败 |
| [S02e.7 57](../agent-execution-cutover/evidence/57.md) | 原时限用例转选卡、原文和写回，03 与 25 补重开、冲突，逐条实时展示未稳定 |
| [58](../agent-execution-cutover/evidence/58.md) | 第二素材超时。04 关闭、撤蓝，84 撤红，85 另核长文件名，不互抵 |
| [59](../agent-execution-cutover/evidence/59.md) | 16、73 专项汇合有据，19 未接正式互调 |
| [60](../agent-execution-cutover/evidence/60.md) | 26、75 部分预演与答复，85 双窗丢响应重开，不证执行失败补做 |
| [61](../agent-execution-cutover/evidence/61.md) | 24、25、86 复核冲突，视频自动资格变化保留原失败 |
| [62](../agent-execution-cutover/evidence/62.md) | 63 停补全，已发预占最终消耗未知 |
| [63](../agent-execution-cutover/evidence/63.md) | 49～54、82 选片和建议，音轨与跨目标组合未签 |
| [81](../agent-execution-cutover/evidence/81.md) | 四线浏览器和旧布局不折算 85 新分母 |
| [87](../agent-execution-cutover/evidence/87.md) | 两种画布审批、鼠标键盘补证，84 自由画布六组写入，未消除间歇风险 |
| [88](../agent-execution-cutover/evidence/88.md) | 保留原回归分母，86 定向复验，未重跑该矩阵 |
| [89](../agent-execution-cutover/evidence/89.md) | 应用 8fb60783a，补验 b979521ad。共享保护沿用其适用范围，迁移一致性保留 |
| [联合复验](../agent-execution-cutover/evidence/joint-s02e7-s05a6.md) | 逐份、共同、红尾蓝头、五报告各按原证据。82 同色合成片不能替代颜色辨别，多报告跨会话组合待验 |
| [S10a 05](../independent-canvas-production/issues/05-assistant-intent.md) | 06、84 复验补镜去向，未复活旧控件 |
| [S10a 27](../independent-canvas-production/issues/27-free-prompt.md) | 37～39 规则和智能编写，已有正文多绑定核对未齐 |
| [S10a 74](../independent-canvas-production/issues/74-originals.md) | 47、83 原件领取，85 在 390 宽两次成功再撤权 POST 403，旧超时根因未定 |
| [S10a 77](../independent-canvas-production/issues/77-assistant-requirements.md) | 48、49 独立验收要求，80 原问题接手未进入 |
| [S10a 79](../independent-canvas-production/issues/79-multi-review.md) | 50、51、82 逐份与共同分开，顺序取前尾后头，未判真实音轨 |
| [S10a 83](../independent-canvas-production/issues/83-optimize.md) | 52～54、82 选问题后单项采用，跨画布组合未验 |
| [S10a 95](../independent-canvas-production/issues/95-layout.md) | 85 遮挡取得编辑权复现，271d5db0b 后鼠标通过。非空差异到候选定位有据，报告全部组合未齐 |
| [S10a 96](../independent-canvas-production/issues/96-handover.md) | 原 375 项 16 通、342 部、17 待。3699e8f57 后 18 通、350 部、7 待，均不回填 |

[S10a 逐版索引](../independent-canvas-production/evidence/96-index.md)与[助手基线](../independent-canvas-production/evidence/assistant-baseline.md)保留。另见 [S05b](../scene-casting-and-looks/evidence/62.md) 244/249、[S09b](../shooting-plan-canvas-delivery/acceptance.md) 76 组及[联合修复](../shooting-plan-canvas-delivery/evidence/joint-casting.md) d8a7471c7。41、82 两路换图和局部替身，81 部分交付、83 新稿副本各按本次样本。85 复查 1440×900 剧本滚动 5→5，767×800 英文微渐变模拟触控加入原画布发出 add-shots，修订 4。原未见请求原因未知。个人额度、逐图许可、真实多账号未核。

**第 86 票仍失败**　7c0528461 的 takeover resume 第 114 行四事件多一项，late_unconfirmed_request 第 153 行输出 0 对预期 75，未进入明确重试。extension_during_takeover 第 178 行超时。S02e.6 decisions 第 128 行自动资格为假，S02e.7 mysql_decisions 第 129 行超时。24 限制视频提示词自动批准后，文本卡对照和专项接管 12 组通过，不能消除原失败。由共享执行维护方和 S11 按 86 原节点核回调时点、预占与决定，下游重试不得新增未授权实收。

## 交接和回归

- [S01b 第 18 票](../agent-observability-coverage/issues/18-change-handoff.md) 复建时按上述方案、轮次、任务、运行、审批、文件及回执关联。入口 18、27、29、38 按人授权复用单项业务，43～54 追制作到采用，62～75 追停止、重领、预留及首次偏差。共用模型、工具、Worker、迟报关联交 S01b 一次核对。专项补核借用授权与重置代次、实际版本、选片和清单范围。旧修改建议改走选卡预演，85 纯布局看操作。业务不读 Trace 或 Phoenix，独立观测待核。
- S02g.1 与后续 .2 需在切换版本重放任务受理、查回、撤权、取消和并发。相对起点 OpenAPI 路径未变，变更模型 CanvasAssistantApprovalAudit、CanvasAssistantLayoutDecision。88 无新增入口或迁移。19、87 与本票分列公共 S02f.4 E6 暂停，实际互调未接入。19 越权三次执行失败无提案，不抵 E6。15 缺注册未开放与已开放但当次无资格的成对产品证据，18、38 仅认各自授权入口。
- S12b 58 仅联合树 6e7b8a2ee。87 对同主体同筛选三件与手选一致、默认零勾选，取消无写，本人只纳入历史视频，建单删除各一、桶少一件、两件字节不变、重放 409，撤权再开 404。单树无本人释放链。集成需按 87 解决 FileManager 冲突并复验子筛选、撤销留用与制作授权并存。文件服务签释放，S13 验跨入口连续切换，真实模型语义、艺术质量、实际费用另验。
- 85 工作台 100 项首轮 37 过、63 未过，五项复跑后 39 过、61 未过。保留逐项结果，未同版逐一对跑基线，不把失败全归既有问题。与 [S10b 联合记录](../delivered-canvas-production/evidence/joint-s10b-s12b-s11.md) 的原 66 项失败分别计。
