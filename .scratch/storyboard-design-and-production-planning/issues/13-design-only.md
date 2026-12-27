# 13: 仅分镜的正式采用

**What to build:** 按审查结论采用有效文字分镜，保留阻断项，不预建片段、提示词或画布。（S09a 用户故事 8、10、39、57、60、121、127）

**Blocked by:** 03, 12

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　A-04、H-01、H-05

- [ ] 在仅做设计的方案中将通过核对的分镜正式采用，独立重读可查实际剧本、专业依据、动作、声画、预计时长和交接。
- [ ] 同时放入须纠正项、可接受风险和优化建议，须纠正项阻止相关范围采用，独立合格范围可留下，未处理项有明确去处。
- [ ] 无演员、无图片、无视频模型时仍能完成有效文字分镜，已采用和待核对数量与实际镜头一致。
- [ ] 重开可从已有分镜继续准备，不预建模型分段、提示词、卡片或画布，不为业务已完成追加模型确认。

## Comments

### S09a 仅设计方案采用

起点 07c355698 已含 03、12。快进 22 后 b703c3b4c 实施，049a99e78 合入 17。公开方案 PUT 新增可选 adopt_draft（任务编号），GET 的 adopted_drafts 以任务编号查对应正式镜头 UUID 数组，未采用位置为 null。沿用已有修订、编辑权、本人任务核验与正式镜头校验。按原回执顺序追加，不替换手稿。任务详情 metadata.eligible_shots 仅为原草案候选位置，服务端保存时重新计算。未改共用 ShotContent 和数据库。本树无 .env，TestClient 重取 /openapi.json 并执行 pnpm --dir front run openapi:gen，合并时重取，与 2fe709334 对比只变更 PlanSave、PlanRead。

- 13.1、13.2　首次方案 PUT 返回 422 不接受 adopt_draft。受控 V2 实际 Worker、Deep Agents、工具及独立审查回执上，混合三镜的风险与建议保留，第二镜必须纠正，正式采用 07 和 08 两镜。保留剧本条目、导演阐述、动作阶段与承接，空位保留在任务核对中。首次跨条目提供声画范围时返回分镜草案格式无效，后续复用 ShotSourceRange 并扩充原 Skill。重复提交返回同一修订，尝试新修订再次采用为 409。审查不完整拒绝，原方案不变。
- 13.3、13.4　首次浏览器找不到采用合格分镜。修后 Node 24.22.1，根目录 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planDraft.browser.mjs --adopt，37113、38113。任务 1ab1a3d4、合入后 e8ee4024，两次均在禁用工具反馈后仍可采用已有合格草案，重开已采用 1 镜待核对 0 镜，独立 GET 声画与镜头编号一致，仍可手写。共三次分镜相关文本请求，媒体请求与画布无增量，三个本票浏览器临时目录已清理。受控 API 混合样本无演员、图片、目标视频模型，采用与重读未增加请求。
- 049a99e78 下 backend/.venv 内 python -m pytest --noconftest tests/agent_validation/test_plan_draft.py tests/agent_validation/test_plan_carry.py tests/agent_validation/test_plan_split.py -q，11 过。前端 typecheck、改动 TSX 的 eslint 通过。跨条目补充后改动的四份生产 Python 用 pylint --persistent=n 评分 10.00。
- 未验真实语义、费用、用量缺失与 MySQL 并发。未用此处无增量替代阶段级视频正对照。尚未逐一验证多人智能交接、跨任务重复表达、逐镜修正与已删除镜头的后续恢复。浏览器只验单镜，混合意见、原稿保护和跨条目范围以受控接口为准。
- 跨条目修后同一测试入口 test_plan_draft.py -k "combined or mixed" 两例通过。补充异常后 -k combined 一例通过，逐条重读交接，部分键缺失在生成阶段退回，完全未分配时审查留下必须纠正项且拒绝采用。
