# 34: 冲突取舍与保留例外

**What to build:** 通过 S03 核对同项不同改法，明确保留后相同差异不再打扰，依据改变可再核。（S09b 用户故事 73、74、77、80、88）

**Blocked by:** 33

**Status:** ready-for-agent

**验收边界**　按 F809 在真实浏览器经公开 API、隔离后端与数据库使用人工核定成果，核对用户操作、正式回执和独立重读。交付本身不调用模型或发起媒体制作。

**规格对照**　F-04、F-05、F-07

- [ ] 首次固定机位、画布改手持、方案改跟拍，借公共差异核对查看上次依据与双方现值，并预览最终结果。
- [ ] 在允许范围内分别验证保留、采用、自定义编辑和暂缓，未应用前不覆盖正式内容，不自动按句合并。
- [ ] 明确保留手持后，相同条件再次进入无需重复答复，仍能主动查看，手持不能成为上次应用的方案值。
- [ ] 方案再改摇摄或局部例外改变时只重核相关内容。实际采用后才更新该项比较依据，首次记录不变。

## Comments

- 基点 2922ba274，合入 5b69b02f5，冲突的 OpenAPI 从本树隔离 FastAPI 重新导出并运行 pnpm --dir front run openapi:gen。核对仅新增 DesignChoice、KeptDesign，调整 DesignUpdateRequest、DesignUpdateReceipt、PlanRead。最终导出与文件内容一致。
- 真实浏览器首败为固定机位改手持、方案改跟拍后等待「冲突取舍」超时。沿用 S03 TextComparison 和 33 的逐字段应用，默认暂缓，支持保留、采用和自定义预览。首次回归发现缺省空项导致「没有差异」消失，拆开内容判定与覆盖权限后通过。正式保留决定随方案保存，按镜卡、字段、三方内容和摄影来源复核，引用、提取来源、局部例外和共同要求不在直接覆盖范围。
- bash /private/tmp/s09b34.sh front/tests/deliveryScope.browser.mjs --resolve-design 通过。独立 MySQL 8.0.39 临时库 6d5aa518dc、文件目录、后端、Worker、真实 Chrome 39734/39834，人工核定合成章 0f07acc8、方案 fdd1edb7、依据 43b3341d、首交画布 8f49bfe1，补镜卡 a89d3fb1。预览采用跟拍再暂缓，独立会话重读整份方案和画布不变。明确保留手持，回执修订 4，applied 空，kept 仅本卡 camera，再开默认折叠仍可查上次固定机位。无取舍覆盖 409，空白自定义和越选取舍均 422。
- 增加局部手持例外重新提示双方不同，撤去例外并将方案改为摇摄后重核，选择自定义缓慢摇摄，回执修订 7，applied 和 kept 仅本卡 camera，独立重读仍无 applied_designs。主动展开再采用，修订 8 仅写 camera，最近依据更新为摇摄和平视，初始回执与固定原文未变。另核对试拍 0e99376f、同章画布 8333f428、文件 fd2eb0b2 使用。制备分析 1 次、媒体 0，交付与取舍阶段任务及受控文字、分析、专业、媒体和视频提交无增量。未接真实模型或制作媒体，未观测用量未知。未另验带运行历史的取舍、筛选切换及只读账号。
- bash /private/tmp/s09b34.sh front/tests/deliveryScope.browser.mjs --update-design 复跑 33 通过。pnpm --dir front run typecheck、PlanDesignComparison 组件 ESLint、uv run pytest -q tests/test_generation_canvas_saved_media.py（8 项）、git diff --check 通过。uv run pylint app 初报 FieldInfo E1101，改用字段校验器后全量通过。保留既有 Vite CSS 嵌套、动态导入和 Node 弃用提示。
