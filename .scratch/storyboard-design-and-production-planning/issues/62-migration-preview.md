# 62: 拆合后的成果迁移

**What to build:** 预览镜头、片段、引用、人工正文和在途任务的对应，只迁移明确完整的成果。（S09a 用户故事 43、44、45、46、47、48、49）

**Blocked by:** 23, 24, 37, 40, 54, 55

**Status:** ready-for-agent

**验收边界**　真实浏览器与 S02a 受控 V2 共用公开业务路径、隔离库、实际 Worker、Deep Agents、Skill、工具和本地受控提供方。只对获准智能步骤核对实际外发，结合工具反馈、回执及重读验收，不制作媒体。

**规格对照**　C-02、C-03、C-04、C-05、C-06、C-07

- [ ] 给含片段、两种拍法、参考、人工正文、在途任务及待办的镜头分别拆分与合并，预览新旧镜头、动作、参与者、配置和成果的对应。
- [ ] 只迁移有明确完整对应的成果，合镜可保留多个片段。局部闪光、冲突参考及跨切点正文无法安全分配时留给人核对。
- [ ] 取消和保存失败保留原安排与有效使用。确认后核对次数、时长、输入和任务归属，不自动拼片、改写人工正文或重发任务。
- [ ] 已有可查消费关系时列明素材、帧、历史及使用影响，缺真实关系时单列待验，不据拟交付内容修改画布。

## Comments

### S09a 独立实施与联验

由 c0ba31f6d 建立 codex-s09a-t62。23 的一次提示归位、24 的相邻合并、37 的主拍法和备选、40 的局部替身与引用、54 的受控编写、55 的人工编辑均已在集成树。保留 37 历史，62 起完整对应的位置可随新镜迁移，替换原来断言拆镜后一律清空的用例。

公开边界依故事 43～49、C-02～C-07。浏览器核对实际预览、取消与提交，公开 API 回执和另一会话 GET 核对有效安排，文件使用位置与任务回执核对归属，受控 V2 以实际外发为准。无法代证真实语义、外部费用及下游实际消费。

- 62.1 首败找不到“制作成果对应”，补预览后仍看不到已排队编写任务。增加方案在途任务查询，打开预览时按章节筛选回执。合成章 2ba99296、方案 7a353391 修订 18，在 12 秒镜头中安排桌边两人、一次换手、2～4 秒替身与指定原件、主拍法 7+5 秒、首段独立备选、图片与视频正文。手写追加“手写保持三声”，暂停 Worker 领取后授权下一份正文，预览能看到原任务编号。规则待办和一次闪光另由 constraints、split 覆盖。
- 62.2 首次合镜主片段实得 0，浏览器因单次交接及替身只在前镜返回 409。修后按前后范围对应，备选仍可切换，合镜两段保持原配置、时长和接点。原件冲突或调度互斥须先在原镜核对。第 6 秒跨段拆分后不产生当前正文，旧稿仍可回看。另复现同编号改时长误迁旧稿、不同动作接点合镜仍成为连续安排。现按编写时位置或最近迁移记录核对，沿用保存视频的接点检查。图片或外部位置无明确时间边界、关联固定或跟随图片的接点均只留原镜记录。
- 62.3 取消拆合后原方案未变；尝试复用退役镜头编号返回 409，独立重读未变。确认后原任务仍排队且回执归属相同，整组受控批次 10 次文本请求，拆合不重发。未自动生成、拼片或覆盖人工正文。保留 54 的受控工具和文本请求验证，不据排队任务推断用量。
- 62.4 当前项目图片有效使用由文件详情 plan_locations 重读，取消不改变，确认后无原镜使用。历史只供回看，不增加有效使用。画布列表及媒体请求无变化。实际交付后的素材消费、选帧和历史使用关系尚无真实样本，单列待联验。未运行 MySQL、真实模型、视频正向对照或阶段全量回归。

契约提交 610a9f89b 增加可选 PlanRead.production_history，例为含 still_positions、video_positions、alternatives、position_prompts 四个数组的只读对象，无拆合制作历史时省略。旧客户端可忽略，不改保存请求或迁移头。同步 dd148f5d0 时自动审批拒绝直接覆盖冲突中的 OpenAPI，先核对基线与两侧 schema，合并 59 的 DirectionRequest 与本票两项变动，隔离 API 返回值与合并稿逐值相等后再生成，去除生成器额外空行后无差异。同步 df85b85cf 时保留两处预览入口。首次同步提交 e52ef67b4 使用默认合并标题，未满足项目提交格式，保留本票历史，由集成代理处理。

复建使用无项目 .env 的独立工作树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。在 backend 执行 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 下从 tests.agent_validation.test_shooting_factory 导入 Replies 和 observe，以 tests.simplification_baseline.workload(Replies(), provider_handler=observe) 取得隔离 client，GET /openapi.json 成功响应写完 front/openapi.json 后在根目录 pnpm --dir front run openapi:gen。

- backend 执行 `.venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_{alternative,merge,constraints,split}.py` 共 21 过。初版目标 pylint 提示条件过多和用户缓存不可写，拆分判断后 `PYLINTHOME="$PWD/.venv/t62-pylint" .venv/bin/python -m pylint app` 10.00。
- 根目录确认 37162 和 38162 空闲，执行 `CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --migration`。沙箱初次禁止回环监听，授权后使用隔离 SQLite、临时文件和本机受控提供方。同步 57 后检测到编辑预览中替身动作显示两次，改用分配后时段显示并保留人工修改。修后章 a9be5e4d、方案 1f91d6a5 修订 18，动作只显示一次，故意改交接物品后返回 422，方案和文件使用独立重读均未变，取消后继续拆合成功。保留既有 Vite 样式、动态导入和 Node 弃用警告。八次浏览器独立库、存储及缓存目录已清理，端口已释放。
- 目标 ESLint 初报 ShotMerge 的宽松空值判断，改为类型判断。typecheck 发现预览使用了项目目标库不支持的 Array.at，浏览器通过后改成等价下标。不涉及生成画布、共享主题或控件，未运行工作台全套、三主题与窄屏全矩阵。
- 最终 `pnpm --dir front run typecheck` 与 `pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PlanShots,ShotSplit,ShotMerge,ProductionImpact}.tsx` 均通过。
