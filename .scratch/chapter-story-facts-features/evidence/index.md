# S06d 同版证据索引

本页按[规格](../spec.md)与[专题设计](../../../docs/development/design/story-facts.md)定位责任票。链接指向票面验收边界、历史初态、首验及修后记录。历史数据不纳入新一轮分母。当前同版未执行，真实语义均未验证，未放行。执行与判分见[复跑清单](acceptance.md)。

## 用户故事

| 编号 | 核对目标 | 责任票 |
| --- | --- | --- |
| 1 | 从创意取用正文后直接查其中的行动 | [01](../issues/01-chapter-action.md) [62](../issues/62-chapter-journeys.md) |
| 2 | 直接粘贴已有章节内容后按原稿的段落、场镜和表格位置核对事实 | [01](../issues/01-chapter-action.md) [07](../issues/07-source-locations.md) [09](../issues/09-source-uses.md) [62](../issues/62-chapter-journeys.md) |
| 3 | 在已有章节的「故事理解」中沿用当前正文和未保存的修改 | [01](../issues/01-chapter-action.md) [50](../issues/50-draft-task.md) [62](../issues/62-chapter-journeys.md) |
| 4 | 只填标题也能创建、保存和离开 | [01](../issues/01-chapter-action.md) [50](../issues/50-draft-task.md) [62](../issues/62-chapter-journeys.md) |
| 5 | 能区分首次提取、按改动更新、整章重析和针对疑问的补查 | [06](../issues/06-analysis-scope.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 6 | 指定片段、对象或一次交接并给出本次生成建议 | [06](../issues/06-analysis-scope.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 7 | 看到这次可读、可改、沿用和仍需授权的范围 | [06](../issues/06-analysis-scope.md) [09](../issues/09-source-uses.md) [39](../issues/39-evidence-delivery.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 8 | 缺少可用模型或工具能力时知道原因，仍能阅读和维护已有内容 | [01](../issues/01-chapter-action.md) [06](../issues/06-analysis-scope.md) [50](../issues/50-draft-task.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 9 | 没有项目图谱、大纲或前章资料时也能分析本章 | [01](../issues/01-chapter-action.md) [06](../issues/06-analysis-scope.md) [62](../issues/62-chapter-journeys.md) |
| 10 | 从原文看对应事实，也能从事实返回每处依据 | [01](../issues/01-chapter-action.md) [07](../issues/07-source-locations.md) [44](../issues/44-question-review.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 11 | 事实使用本章实际辨认出的身份、故事角色和逐处指代 | [01](../issues/01-chapter-action.md) [08](../issues/08-prerequisites.md) [12](../issues/12-participants.md) [47](../issues/47-reference-impact.md) [62](../issues/62-chapter-journeys.md) |
| 12 | 同一句中的两个「他」和省略的主语分别指向已核对的位置 | [08](../issues/08-prerequisites.md) [12](../issues/12-participants.md) [62](../issues/62-chapter-journeys.md) |
| 13 | 「他拿走自己的手机」在两个合理人选间待定时先保留原句和疑问 | [08](../issues/08-prerequisites.md) [58](../issues/58-extraction-variants.md) [62](../issues/62-chapter-journeys.md) |
| 14 | 同段已经明确的房间陈设继续可用 | [08](../issues/08-prerequisites.md) [35](../issues/35-independent-adoption.md) [58](../issues/58-extraction-variants.md) [62](../issues/62-chapter-journeys.md) |
| 15 | 可辨认的蒙面人、明确要保密的姓名以及已有可靠自动判断的对象能按实际精度使用 | [08](../issues/08-prerequisites.md) [10](../issues/10-identity-referral.md) [62](../issues/62-chapter-journeys.md) |
| 16 | 发现「另一位林先生」时看到新线索、反证及受影响的判断 | [10](../issues/10-identity-referral.md) [47](../issues/47-reference-impact.md) [62](../issues/62-chapter-journeys.md) |
| 17 | 身份合并、拆分或故事角色改归属后，只自动更新能唯一对应的引用 | [47](../issues/47-reference-impact.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 18 | 有效的场记、注释和设定可提供线索，纯拍法或上集回顾保留各自用途 | [06](../issues/06-analysis-scope.md) [09](../issues/09-source-uses.md) [30](../issues/30-first-omissions.md) [62](../issues/62-chapter-journeys.md) |
| 19 | 调整分类排除、解释或人工决定后看到本次实际受到影响的事实 | [09](../issues/09-source-uses.md) [46](../issues/46-review-undo.md) [48](../issues/48-evidence-loss.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 20 | 把伸手、递出、接住读成一次完整交接，同时能找到关键变化位置 | [11](../issues/11-event-boundaries.md) [13](../issues/13-multi-transfer.md) |
| 21 | 同句中把钥匙交给江涛、把眼镜交给阿旧能够分别核对 | [13](../issues/13-multi-transfer.md) |
| 22 | 一次递出数件物品时仍能分别查到各自的归属与结果 | [13](../issues/13-multi-transfer.md) |
| 23 | 两次实际发生的事故和多个人回忆同一次事故能被区分 | [09](../issues/09-source-uses.md) [11](../issues/11-event-boundaries.md) [13](../issues/13-multi-transfer.md) |
| 24 | 分别看见打算归还、正在递出、被拒绝、没有接住和确已交付 | [11](../issues/11-event-boundaries.md) [13](../issues/13-multi-transfer.md) [20](../issues/20-holding-transfer.md) |
| 25 | 爆炸能独立成立，只写钥匙失踪时保留原因未知 | [11](../issues/11-event-boundaries.md) |
| 26 | 同一身份的青年和老年在同一事件里可以各自行动 | [12](../issues/12-participants.md) |
| 27 | 同一人能兼有多种作用，多人也能共同搬一件东西 | [12](../issues/12-participants.md) [13](../issues/13-multi-transfer.md) |
| 28 | 保留「偷取」「归还」「拒收」等具体动词及工具、来源、目标 | [01](../issues/01-chapter-action.md) [11](../issues/11-event-boundaries.md) [12](../issues/12-participants.md) |
| 29 | 能区分远程下令者、现场行动者、仅被谈及者和缺席所有者 | [12](../issues/12-participants.md) [16](../issues/16-event-links.md) |
| 30 | 能按原意区分群体与独立行动的成员 | [12](../issues/12-participants.md) |
| 31 | 同一事件中的同名人物、两副相似眼镜以及需要追踪的部件各有可追溯的所指 | [12](../issues/12-participants.md) [13](../issues/13-multi-transfer.md) [16](../issues/16-event-links.md) |
| 32 | 所有者只从拥有关系读取 | [02](../issues/02-standalone-relation.md) [16](../issues/16-event-links.md) [21](../issues/21-ownership-periods.md) [56](../issues/56-ownership-regression.md) |
| 33 | 既能从工程师查他的眼镜，也能从眼镜反查工程师 | [02](../issues/02-standalone-relation.md) [16](../issues/16-event-links.md) [21](../issues/21-ownership-periods.md) [55](../issues/55-structured-reopen.md) [56](../issues/56-ownership-regression.md) |
| 34 | 原文明示「工程师的眼镜」时能找回工程师这个缺席关联者 | [05](../issues/05-missing-participant.md) [12](../issues/12-participants.md) [16](../issues/16-event-links.md) [21](../issues/21-ownership-periods.md) [34](../issues/34-positive-owner.md) [56](../issues/56-ownership-regression.md) [62](../issues/62-chapter-journeys.md) |
| 35 | 只确认递交、代管或使用时，系统不推断物件归谁 | [16](../issues/16-event-links.md) [20](../issues/20-holding-transfer.md) [21](../issues/21-ownership-periods.md) [32](../issues/32-explicit-conflict.md) [34](../issues/34-positive-owner.md) [40](../issues/40-new-evidence.md) [56](../issues/56-ownership-regression.md) |
| 36 | 明确的共同所有能分别记录各方和有据的份额 | [21](../issues/21-ownership-periods.md) [32](../issues/32-explicit-conflict.md) [56](../issues/56-ownership-regression.md) |
| 37 | 借用、赠与、买卖中约定、交付和生效分别判断 | [21](../issues/21-ownership-periods.md) [56](../issues/56-ownership-regression.md) |
| 38 | 组织拥有场所、个人管理场所、他人实际控制设备可以分别成立 | [15](../issues/15-places-organizations.md) [21](../issues/21-ownership-periods.md) |
| 39 | 直接交代亲属或师徒关系的原句能独立支持关系 | [02](../issues/02-standalone-relation.md) [14](../issues/14-relation-semantics.md) |
| 40 | 「林叔」、明确是亲属、明确为养父保留不同精度 | [14](../issues/14-relation-semantics.md) |
| 41 | 合伙关系交换双方仍是同一条，师徒互换则需要重新核对 | [14](../issues/14-relation-semantics.md) |
| 42 | 成员、外聘任职和组织隶属分开，职务限定到相应任职 | [15](../issues/15-places-organizations.md) [55](../issues/55-structured-reopen.md) |
| 43 | 能区分场所与机构、相邻与包含、临时连接与构成部件 | [15](../issues/15-places-organizations.md) |
| 44 | 「门左侧」保留原文参照，镜头要求的画面左侧单独处理 | [15](../issues/15-places-organizations.md) |
| 45 | 有意识的神剑收徒等特殊设定可以按实际依据核对 | [14](../issues/14-relation-semantics.md) [15](../issues/15-places-organizations.md) |
| 46 | 一条关系可由多次事件共同支持，反向复述和共同邻居不会多造关系 | [02](../issues/02-standalone-relation.md) [14](../issues/14-relation-semantics.md) [16](../issues/16-event-links.md) |
| 47 | 区分今天的回忆与十年前的事故 | [17](../issues/17-story-time.md) |
| 48 | 梦境、假设、否定、平行世界及现实分别限定判断 | [17](../issues/17-story-time.md) |
| 49 | 「三天后」能找到参照，「很久以前」保留模糊程度 | [17](../issues/17-story-time.md) [19](../issues/19-relation-periods.md) |
| 50 | 长事件中可以有其他事件发生，先后不明的片段保持未定 | [17](../issues/17-story-time.md) |
| 51 | 初见某人戴着眼镜时仅记当时状态，明确摘下时可核实此前佩戴 | [18](../issues/18-state-changes.md) |
| 52 | 能分清持续、结束、明确否定和未再提及 | [18](../issues/18-state-changes.md) [19](../issues/19-relation-periods.md) |
| 53 | 同一物件在交接完成时联动旧持有结束和新持有成立 | [20](../issues/20-holding-transfer.md) |
| 54 | 新关系只结束明确互斥或已被替换的旧关系 | [19](../issues/19-relation-periods.md) [20](../issues/20-holding-transfer.md) [21](../issues/21-ownership-periods.md) |
| 55 | 离职后重新入职能查到两段任职及中间空档 | [19](../issues/19-relation-periods.md) [48](../issues/48-evidence-loss.md) |
| 56 | 删除离职日期的唯一依据后仍可看到曾经任职，现状重新待核对 | [31](../issues/31-fact-coverage.md) [48](../issues/48-evidence-loss.md) |
| 57 | 电池过热导致手机关机时能从关机追到那次过热 | [22](../issues/22-causal-links.md) [55](../issues/55-structured-reopen.md) |
| 58 | 能区分共同必要条件、多个可能原因、行动目的和实际后果 | [22](../issues/22-causal-links.md) [31](../issues/31-fact-coverage.md) [55](../issues/55-structured-reopen.md) |
| 59 | 两件事仅有先后或遥远的因果联系时保持原有证据强度 | [22](../issues/22-causal-links.md) [55](../issues/55-structured-reopen.md) |
| 60 | 「阿旧相信林渡拥有眼镜」可以成立，而眼镜的真正归属另有结论 | [23](../issues/23-statements.md) [24](../issues/24-beliefs.md) [32](../issues/32-explicit-conflict.md) [56](../issues/56-ownership-regression.md) |
| 61 | 能区分原文明示误认、只是相信和单纯猜测 | [24](../issues/24-beliefs.md) [32](../issues/32-explicit-conflict.md) [56](../issues/56-ownership-regression.md) |
| 62 | 阿旧的误认在纠正后仍能追溯，即使真正所有者尚未写明 | [24](../issues/24-beliefs.md) [25](../issues/25-information-reception.md) |
| 63 | 两个人互指对方拿走钥匙时保留两次陈述 | [23](../issues/23-statements.md) [24](../issues/24-beliefs.md) |
| 64 | 转述、自称、录音和广播能查到原说话人、转述者和具体内容 | [23](../issues/23-statements.md) [25](../issues/25-information-reception.md) |
| 65 | 正常对话可依据回应推断接收，旁听者只听到一部分时有相应范围 | [25](../issues/25-information-reception.md) |
| 66 | 林渡作出澄清后能分别看谁听见、谁理解、谁接受 | [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) [56](../issues/56-ownership-regression.md) |
| 67 | 只有观众听清的话不会变成人物已知的信息 | [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) |
| 68 | 区分明确不知情、无从判断、怀疑、相信和不相信 | [24](../issues/24-beliefs.md) [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) |
| 69 | 遗忘、恢复记忆和改变看法能找到剧情中的发生位置 | [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) |
| 70 | 保留反问、玩笑、试探、承诺和谎言等话语性质 | [23](../issues/23-statements.md) |
| 71 | 不可靠旁白、第一人称回忆及有必要的多层心理判断保留来源 | [23](../issues/23-statements.md) [24](../issues/24-beliefs.md) |
| 72 | 后文揭示真名时可辨认前文的同一人，同时保留当时的知情范围 | [24](../issues/24-beliefs.md) [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) |
| 73 | 能按对象查有辨认或剧情价值的称谓、职业、经历、能力、声音、外貌和行为线索 | [26](../issues/26-context-features.md) [31](../issues/31-fact-coverage.md) [55](../issues/55-structured-reopen.md) |
| 74 | 区分长期特征、某个故事角色的特征、阶段状态和一次行动中的细节 | [26](../issues/26-context-features.md) [27](../issues/27-feature-continuity.md) |
| 75 | 没有可靠身份归属的线索可先留在具体提及、指代注解或事件参与者上 | [26](../issues/26-context-features.md) [47](../issues/47-reference-impact.md) |
| 76 | 已记录的持有、位置或状态能直接作为特征依据 | [27](../issues/27-feature-continuity.md) [55](../issues/55-structured-reopen.md) |
| 77 | 需追踪的眼镜可单独查佩戴关系，普通装束可以只作外观描述 | [27](../issues/27-feature-continuity.md) |
| 78 | 显示屏从正常到花屏、黑屏再到破碎可分段查看 | [18](../issues/18-state-changes.md) [27](../issues/27-feature-continuity.md) |
| 79 | 左手拿钥匙、随后右手开门的两处记录都能查到 | [18](../issues/18-state-changes.md) [27](../issues/27-feature-continuity.md) |
| 80 | 同一身份拆开后，特征按实际出处重新归属，难以判断的留待核对 | [47](../issues/47-reference-impact.md) [49](../issues/49-incremental-update.md) [62](../issues/62-chapter-journeys.md) |
| 81 | 普通动作只留在事件里，指定的重要细节可以重点追踪 | [26](../issues/26-context-features.md) [27](../issues/27-feature-continuity.md) |
| 82 | 每个可独立采用的关键判断能列出实际用到的原文、解释、身份和其他判断 | [02](../issues/02-standalone-relation.md) [07](../issues/07-source-locations.md) [22](../issues/22-causal-links.md) [26](../issues/26-context-features.md) [28](../issues/28-support-groups.md) [55](../issues/55-structured-reopen.md) [62](../issues/62-chapter-journeys.md) |
| 83 | 重复的同一句话和不相邻的多处引文精确到各自位置 | [07](../issues/07-source-locations.md) [28](../issues/28-support-groups.md) [29](../issues/29-text-coverage.md) [63](../issues/63-layout-acceptance.md) |
| 84 | 明确区分原文明示、人物说法、推断及人工补充，并看见各自支持或反驳哪一点 | [28](../issues/28-support-groups.md) [33](../issues/33-support-review.md) [44](../issues/44-question-review.md) |
| 85 | 只有合读才能成立的多处依据一起核对，另一组完整依据仍可独立支持 | [28](../issues/28-support-groups.md) [48](../issues/48-evidence-loss.md) [52](../issues/52-historical-restore.md) |
| 86 | 转述、摘要、自动重试和回传资料能追到原始出处 | [28](../issues/28-support-groups.md) [36](../issues/36-later-evidence.md) [48](../issues/48-evidence-loss.md) |
| 87 | 核对同一物件、人物、剧情时间和条件下的冲突 | [17](../issues/17-story-time.md) [19](../issues/19-relation-periods.md) [21](../issues/21-ownership-periods.md) [24](../issues/24-beliefs.md) [28](../issues/28-support-groups.md) [32](../issues/32-explicit-conflict.md) [33](../issues/33-support-review.md) [36](../issues/36-later-evidence.md) [48](../issues/48-evidence-loss.md) [56](../issues/56-ownership-regression.md) |
| 88 | 选段存在但只证明「递交」时，能看到它为何不足以证明「拥有」 | [21](../issues/21-ownership-periods.md) [28](../issues/28-support-groups.md) [32](../issues/32-explicit-conflict.md) [33](../issues/33-support-review.md) [34](../issues/34-positive-owner.md) [40](../issues/40-new-evidence.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) |
| 89 | 系统发现自洽的错误归属时还会回查原文中可能漏掉的关联者 | [33](../issues/33-support-review.md) [34](../issues/34-positive-owner.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [59](../issues/59-combined-validation.md) [62](../issues/62-chapter-journeys.md) |
| 90 | 第一次分析即使没有历史清单，也能检查关键遗漏和同段多件事 | [29](../issues/29-text-coverage.md) [30](../issues/30-first-omissions.md) [31](../issues/31-fact-coverage.md) [34](../issues/34-positive-owner.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [58](../issues/58-extraction-variants.md) [59](../issues/59-combined-validation.md) |
| 91 | 某处确实没有要提取的事实时可以核实为空 | [29](../issues/29-text-coverage.md) [30](../issues/30-first-omissions.md) [31](../issues/31-fact-coverage.md) [34](../issues/34-positive-owner.md) [37](../issues/37-batch-progress.md) |
| 92 | 同一原文可同时支持动作、关系和认知 | [07](../issues/07-source-locations.md) [28](../issues/28-support-groups.md) [29](../issues/29-text-coverage.md) [30](../issues/30-first-omissions.md) [31](../issues/31-fact-coverage.md) [37](../issues/37-batch-progress.md) |
| 93 | 明确区分证据不足、反证、原文留白与未完成的分析 | [03](../issues/03-response-integrity.md) [08](../issues/08-prerequisites.md) [28](../issues/28-support-groups.md) [29](../issues/29-text-coverage.md) [30](../issues/30-first-omissions.md) [31](../issues/31-fact-coverage.md) [33](../issues/33-support-review.md) [35](../issues/35-independent-adoption.md) [37](../issues/37-batch-progress.md) [41](../issues/41-stop-conditions.md) [44](../issues/44-question-review.md) [45](../issues/45-human-decisions.md) |
| 94 | 高影响或容易混淆的判断优先对照原始证据与反证 | [32](../issues/32-explicit-conflict.md) [33](../issues/33-support-review.md) [57](../issues/57-review-variants.md) [58](../issues/58-extraction-variants.md) [59](../issues/59-combined-validation.md) |
| 95 | 从具体问题查看缺少的参与者、错误端点、原句和允许修正的范围 | [03](../issues/03-response-integrity.md) [05](../issues/05-missing-participant.md) [10](../issues/10-identity-referral.md) [16](../issues/16-event-links.md) [34](../issues/34-positive-owner.md) [39](../issues/39-evidence-delivery.md) [44](../issues/44-question-review.md) [63](../issues/63-layout-acceptance.md) |
| 96 | 查证可以找回已读位置，也可以在授权内取得原先没有看到的新材料 | [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [41](../issues/41-stop-conditions.md) [43](../issues/43-autonomy-limits.md) [58](../issues/58-extraction-variants.md) |
| 97 | 不同问题能分别指出无匹配、尚未建立、仍有剩余、无权或读取失败 | [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [41](../issues/41-stop-conditions.md) [43](../issues/43-autonomy-limits.md) |
| 98 |  Agent 能依据反馈自主选择证据并在同一任务中修正结果 | [05](../issues/05-missing-participant.md) [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [42](../issues/42-task-recovery.md) [43](../issues/43-autonomy-limits.md) |
| 99 | 只补交缺少的关联参与者时保留已核实的动作和端点 | [05](../issues/05-missing-participant.md) [34](../issues/34-positive-owner.md) [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [43](../issues/43-autonomy-limits.md) [56](../issues/56-ownership-regression.md) |
| 100 | 新反证能重开本任务内相关未采用的自动判断 | [36](../issues/36-later-evidence.md) [46](../issues/46-review-undo.md) [49](../issues/49-incremental-update.md) [56](../issues/56-ownership-regression.md) |
| 101 | 修正同时核对新引入的冲突 | [34](../issues/34-positive-owner.md) [36](../issues/36-later-evidence.md) [41](../issues/41-stop-conditions.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [59](../issues/59-combined-validation.md) |
| 102 | 直接返回、分批、工具提交和恢复后的判断受到相同约束 | [03](../issues/03-response-integrity.md) [29](../issues/29-text-coverage.md) [36](../issues/36-later-evidence.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [42](../issues/42-task-recovery.md) [56](../issues/56-ownership-regression.md) [60](../issues/60-mysql-decisions.md) |
| 103 | 缺一条关系时仍能保留已证实的交接与陈述 | [35](../issues/35-independent-adoption.md) [36](../issues/36-later-evidence.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [56](../issues/56-ownership-regression.md) [64](../issues/64-acceptance.md) |
| 104 | 一个必要变化的两端不能分开生效 | [20](../issues/20-holding-transfer.md) [35](../issues/35-independent-adoption.md) [36](../issues/36-later-evidence.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [56](../issues/56-ownership-regression.md) [60](../issues/60-mysql-decisions.md) [64](../issues/64-acceptance.md) |
| 105 | 分批分析中断后能看见已验证进度、实际采用部分和剩余缺口 | [35](../issues/35-independent-adoption.md) [36](../issues/36-later-evidence.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [42](../issues/42-task-recovery.md) [64](../issues/64-acceptance.md) |
| 106 | 没有进展或额度不足时说明停止位置和可行选择 | [41](../issues/41-stop-conditions.md) [42](../issues/42-task-recovery.md) [43](../issues/43-autonomy-limits.md) [61](../issues/61-mysql-budgets.md) [64](../issues/64-acceptance.md) |
| 107 | 可独立证明完成时省去多余确认，必要判断未完成时仍能看见缺口 | [30](../issues/30-first-omissions.md) [31](../issues/31-fact-coverage.md) [35](../issues/35-independent-adoption.md) [37](../issues/37-batch-progress.md) [41](../issues/41-stop-conditions.md) [42](../issues/42-task-recovery.md) [43](../issues/43-autonomy-limits.md) [61](../issues/61-mysql-budgets.md) [64](../issues/64-acceptance.md) |
| 108 | 在故事理解里集中查看需要决定的问题，普通可靠结果可以直接查阅 | [44](../issues/44-question-review.md) [45](../issues/45-human-decisions.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 109 | 比较原判断、新判断、支持、反证、适用范围和联动影响 | [44](../issues/44-question-review.md) [45](../issues/45-human-decisions.md) [46](../issues/46-review-undo.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 110 | 分别执行纠正理解、澄清原意、确认有意留白和修改正文 | [45](../issues/45-human-decisions.md) [46](../issues/46-review-undo.md) [51](../issues/51-formal-save.md) [62](../issues/62-chapter-journeys.md) |
| 111 | 可以分期处理冲突、保留仍成立的部分或暂缓 | [19](../issues/19-relation-periods.md) [45](../issues/45-human-decisions.md) [46](../issues/46-review-undo.md) [48](../issues/48-evidence-loss.md) [62](../issues/62-chapter-journeys.md) |
| 112 | 明确的人工决定在重析时得到保护，撤销前能重新检查关联内容 | [46](../issues/46-review-undo.md) [49](../issues/49-incremental-update.md) [52](../issues/52-historical-restore.md) [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [62](../issues/62-chapter-journeys.md) |
| 113 | 新增自动判断时不必先保存草稿，关闭重开仍可找到相应工作和未决项 | [50](../issues/50-draft-task.md) [51](../issues/51-formal-save.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 114 | 正式章节的自动分析可以供本章使用，正式保存才更新可共享的内容 | [51](../issues/51-formal-save.md) [54](../issues/54-consumer-scope.md) [62](../issues/62-chapter-journeys.md) |
| 115 | 只纠正一条事实也能正式保存，重开能区分相同正文下的不同决定 | [51](../issues/51-formal-save.md) [52](../issues/52-historical-restore.md) [55](../issues/55-structured-reopen.md) [62](../issues/62-chapter-journeys.md) |
| 116 | 重析失败时保住有效旧值，依据已经失效的部分标清原因 | [38](../issues/38-large-results.md) [46](../issues/46-review-undo.md) [48](../issues/48-evidence-loss.md) [49](../issues/49-incremental-update.md) [52](../issues/52-historical-restore.md) [62](../issues/62-chapter-journeys.md) |
| 117 | 整条历史恢复先进入本机编辑，按现有依据复核后再保存 | [52](../issues/52-historical-restore.md) [55](../issues/55-structured-reopen.md) [62](../issues/62-chapter-journeys.md) |
| 118 | 分析期间可以继续写作，返回较早的结果不会抢走焦点或覆盖新输入 | [50](../issues/50-draft-task.md) [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) |
| 119 | 取消、接管或放弃草稿后保留此前已生效的独立成果 | [42](../issues/42-task-recovery.md) [50](../issues/50-draft-task.md) [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [62](../issues/62-chapter-journeys.md) |
| 120 | 窗口或设备同时变更同一判断时先核对差异 | [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [62](../issues/62-chapter-journeys.md) |
| 121 | 请求超时后先找回原回执，恢复时沿用已消耗额度 | [42](../issues/42-task-recovery.md) [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [61](../issues/61-mysql-budgets.md) [62](../issues/62-chapter-journeys.md) |
| 122 | 能查到某个剧情位置可用的判断、明示限制及剩余疑问 | [51](../issues/51-formal-save.md) [54](../issues/54-consumer-scope.md) [62](../issues/62-chapter-journeys.md) [64](../issues/64-acceptance.md) |
| 123 | 章节改判不会改写已采用剧本、拍摄方案和画布 | [52](../issues/52-historical-restore.md) [54](../issues/54-consumer-scope.md) [62](../issues/62-chapter-journeys.md) [64](../issues/64-acceptance.md) |
| 124 | 用同一组眼镜样本分开检查误采、误拦、正确归属漏交和动作保留 | [04](../issues/04-judgment-scoring.md) [33](../issues/33-support-review.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [59](../issues/59-combined-validation.md) [64](../issues/64-acceptance.md) |
| 125 | 对照实际提交、复核反馈、各阶段结果和最终重读 | [03](../issues/03-response-integrity.md) [04](../issues/04-judgment-scoring.md) [05](../issues/05-missing-participant.md) [29](../issues/29-text-coverage.md) [38](../issues/38-large-results.md) [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [43](../issues/43-autonomy-limits.md) [55](../issues/55-structured-reopen.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [58](../issues/58-extraction-variants.md) [59](../issues/59-combined-validation.md) [60](../issues/60-mysql-decisions.md) [61](../issues/61-mysql-budgets.md) [62](../issues/62-chapter-journeys.md) [64](../issues/64-acceptance.md) |
| 126 | 在相同预算下对比自主补查、程序代查与安全停止 | [40](../issues/40-new-evidence.md) [41](../issues/41-stop-conditions.md) [43](../issues/43-autonomy-limits.md) [58](../issues/58-extraction-variants.md) [59](../issues/59-combined-validation.md) [61](../issues/61-mysql-budgets.md) [64](../issues/64-acceptance.md) |
| 127 | 按同一交付版本逐项区分受控验证、真实语义和后续联验 | [04](../issues/04-judgment-scoring.md) [43](../issues/43-autonomy-limits.md) [57](../issues/57-review-variants.md) [58](../issues/58-extraction-variants.md) [59](../issues/59-combined-validation.md) [64](../issues/64-acceptance.md) |

## 专题样本

| 编号 | 样本 | 责任票 | 适用范围 |
| --- | --- | --- | --- |
| T01 | 眼镜交接 | [01](../issues/01-chapter-action.md) [04](../issues/04-judgment-scoring.md) [05](../issues/05-missing-participant.md) [11](../issues/11-event-boundaries.md) [16](../issues/16-event-links.md) [20](../issues/20-holding-transfer.md) [30](../issues/30-first-omissions.md) [32](../issues/32-explicit-conflict.md) [33](../issues/33-support-review.md) [34](../issues/34-positive-owner.md) [35](../issues/35-independent-adoption.md) [39](../issues/39-evidence-delivery.md) [40](../issues/40-new-evidence.md) [43](../issues/43-autonomy-limits.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [59](../issues/59-combined-validation.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T02 | 所有者亲自递交 | [21](../issues/21-ownership-periods.md) [56](../issues/56-ownership-regression.md) | 章内受控 |
| T03 | 多物品同时交接 | [13](../issues/13-multi-transfer.md) [20](../issues/20-holding-transfer.md) [30](../issues/30-first-omissions.md) [35](../issues/35-independent-adoption.md) [58](../issues/58-extraction-variants.md) | 章内受控 |
| T04 | 共同所有 | [04](../issues/04-judgment-scoring.md) [21](../issues/21-ownership-periods.md) [32](../issues/32-explicit-conflict.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) | 章内受控 |
| T05 | 借用、赠与、买卖 | [20](../issues/20-holding-transfer.md) [21](../issues/21-ownership-periods.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) | 章内受控 |
| T06 | 缺席关联人物 | [05](../issues/05-missing-participant.md) [12](../issues/12-participants.md) [16](../issues/16-event-links.md) [34](../issues/34-positive-owner.md) [56](../issues/56-ownership-regression.md) | 章内受控 |
| T07 | 同名人物、重复代词 | [07](../issues/07-source-locations.md) [08](../issues/08-prerequisites.md) [10](../issues/10-identity-referral.md) [12](../issues/12-participants.md) [16](../issues/16-event-links.md) [26](../issues/26-context-features.md) [47](../issues/47-reference-impact.md) [58](../issues/58-extraction-variants.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T08 | 谎言、猜测、误认 | [04](../issues/04-judgment-scoring.md) [23](../issues/23-statements.md) [24](../issues/24-beliefs.md) [32](../issues/32-explicit-conflict.md) [33](../issues/33-support-review.md) [36](../issues/36-later-evidence.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [59](../issues/59-combined-validation.md) | 章内受控 |
| T09 | 澄清但未接收 | [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T10 | 回忆、倒叙、时间跳跃 | [11](../issues/11-event-boundaries.md) [17](../issues/17-story-time.md) [18](../issues/18-state-changes.md) [24](../issues/24-beliefs.md) | 章内受控 |
| T11 | 关系结束后再次成立 | [18](../issues/18-state-changes.md) [19](../issues/19-relation-periods.md) | 章内受控 |
| T12 | 场所、组织、空间关系 | [02](../issues/02-standalone-relation.md) [14](../issues/14-relation-semantics.md) [15](../issues/15-places-organizations.md) [31](../issues/31-fact-coverage.md) [55](../issues/55-structured-reopen.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T13 | 多个原因共同作用 | [22](../issues/22-causal-links.md) [31](../issues/31-fact-coverage.md) [55](../issues/55-structured-reopen.md) [59](../issues/59-combined-validation.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T14 | 跨段、跨章补充证据 | [07](../issues/07-source-locations.md) [28](../issues/28-support-groups.md) [36](../issues/36-later-evidence.md) [37](../issues/37-batch-progress.md) [39](../issues/39-evidence-delivery.md) [44](../issues/44-question-review.md) [48](../issues/48-evidence-loss.md) [58](../issues/58-extraction-variants.md) [62](../issues/62-chapter-journeys.md) [63](../issues/63-layout-acceptance.md) | 本章及给定资料，跨章协作另验 |
| T15 | 人工决定与新反证 | [10](../issues/10-identity-referral.md) [28](../issues/28-support-groups.md) [36](../issues/36-later-evidence.md) [44](../issues/44-question-review.md) [45](../issues/45-human-decisions.md) [46](../issues/46-review-undo.md) [49](../issues/49-incremental-update.md) [53](../issues/53-edit-takeover.md) [60](../issues/60-mysql-decisions.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T16 | 原文信息不足 | [08](../issues/08-prerequisites.md) [28](../issues/28-support-groups.md) [30](../issues/30-first-omissions.md) [35](../issues/35-independent-adoption.md) [41](../issues/41-stop-conditions.md) [43](../issues/43-autonomy-limits.md) [44](../issues/44-question-review.md) [45](../issues/45-human-decisions.md) | 章内受控 |
| T17 | 结构化原稿及重复标题 | [03](../issues/03-response-integrity.md) [07](../issues/07-source-locations.md) [09](../issues/09-source-uses.md) [29](../issues/29-text-coverage.md) [30](../issues/30-first-omissions.md) [63](../issues/63-layout-acceptance.md) | 章内受控 |
| T18 | 大量独立事实 | [31](../issues/31-fact-coverage.md) [37](../issues/37-batch-progress.md) [38](../issues/38-large-results.md) [42](../issues/42-task-recovery.md) [58](../issues/58-extraction-variants.md) [63](../issues/63-layout-acceptance.md) | 章内受控 |
| T19 | 工程师委托林渡保管，但未说明所有权 | [04](../issues/04-judgment-scoring.md) [21](../issues/21-ownership-periods.md) [33](../issues/33-support-review.md) [34](../issues/34-positive-owner.md) [40](../issues/40-new-evidence.md) [41](../issues/41-stop-conditions.md) [43](../issues/43-autonomy-limits.md) [56](../issues/56-ownership-regression.md) [57](../issues/57-review-variants.md) | 章内受控 |
| T20 | 删除唯一能够证明关系结束时间的出处 | [48](../issues/48-evidence-loss.md) [49](../issues/49-incremental-update.md) [55](../issues/55-structured-reopen.md) [62](../issues/62-chapter-journeys.md) | 章内受控 |
| T21 | 同一关系先结束、再次建立 | [19](../issues/19-relation-periods.md) [45](../issues/45-human-decisions.md) [48](../issues/48-evidence-loss.md) | 章内受控 |
| T22 | 本章自动重析完成但尚未正式保存 | [51](../issues/51-formal-save.md) [54](../issues/54-consumer-scope.md) | 本章及给定资料，跨章协作另验 |
| T23 | 创作者选择仅留本章，其他章节主动查证 | [51](../issues/51-formal-save.md) [54](../issues/54-consumer-scope.md) | 本章及给定资料，跨章协作另验 |
| T24 | 剧本从交给乙手动改为交给丙 | [54](../issues/54-consumer-scope.md) | 只交接限制，不计本阶段通过 |
| T25 | 同一身份的两个阶段同时出现 | [12](../issues/12-participants.md) [26](../issues/26-context-features.md) [27](../issues/27-feature-continuity.md) [47](../issues/47-reference-impact.md) [62](../issues/62-chapter-journeys.md) | 仅章内阶段、知情，制作另验 |
| T26 | 澄清内容只有观众听清 | [25](../issues/25-information-reception.md) [54](../issues/54-consumer-scope.md) | 仅章内阶段、知情，制作另验 |
| T27 | 早期项目关系已结束，后续章节未再提及 | [54](../issues/54-consumer-scope.md) | 本章及给定资料，跨章协作另验 |
| T28 | 旧版历史恢复、浏览器草稿及迟到任务 | [42](../issues/42-task-recovery.md) [50](../issues/50-draft-task.md) [52](../issues/52-historical-restore.md) [53](../issues/53-edit-takeover.md) [55](../issues/55-structured-reopen.md) [60](../issues/60-mysql-decisions.md) [61](../issues/61-mysql-budgets.md) [62](../issues/62-chapter-journeys.md) | 本章及给定资料，跨章协作另验 |
| T29 | 同一多章批次采用不同完成顺序 | [54](../issues/54-consumer-scope.md) | 本章及给定资料，跨章协作另验 |
| T30 | 画面遮挡或媒体缺少声音 | [54](../issues/54-consumer-scope.md) | 只交接限制，不计本阶段通过 |
