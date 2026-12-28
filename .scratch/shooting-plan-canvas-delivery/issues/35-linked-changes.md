# 35: 批量核对与配套生效

**What to build:** 独立修改可先应用，配套对白、说话人和交接一起处理，未决选择可继续。（S09b 用户故事 17、46、76、77、78、79、80）

**Blocked by:** 14, 34

**Status:** ready-for-agent

**验收边界**　按 F809 在真实浏览器经公开 API、隔离后端与数据库使用人工核定成果，核对用户操作、正式回执和独立重读。交付本身不调用模型或发起媒体制作。

**规格对照**　F-06、F-07

- [ ] 同批放入独立镜头、共同争议和配套的对白与说话人、动作与交接状态。展示适用范围、关联项和不可拆分原因。
- [ ] 独立获准且无冲突部分先完成，配套项不能只选一半，取消与共同采用后均无半套关系。
- [ ] 按专业、场次或镜头切换筛选与详情，保留输入及选择，区分总体、已选和未决数，不默认批准全部。
- [ ] 正式回执与重开结果一致，可继续处理余项。只读查看无提交，选择变化不直接写入正式稿。

## Comments

- 从 35eccc833 起步，快进至 6ef38677b 后合入 0163ed8bb。浏览器首败为等待「筛选专业」超时。沿用 34 的取舍与 14 的对白、调度展示，按专业、场次和镜头定位，筛选保留输入与决定。以同一剧本条目或转交物关联有变动的镜卡，服务端按正式依据重算关联并整组采用，首次调整保留原镜头与估时。
- bash /private/tmp/s09b35.sh front/tests/planContinuityDelivery.browser.mjs --batch 通过。合入后复验 Chrome 37135/38135、隔离后端、实际 Worker、临时 MySQL 8.0.39 ad782fabbb 和独立文件目录。人工核定合成章 f1b3db38、方案 43a13318、依据 0d8398d5、修订 8 首交三镜至画布 45ff0590。初始 0 选 3 未决，手持改自定义后切换筛选再取消，独立会话重读方案和画布无变化。另开只读窗口可查看配套，无提交控件。
- 第三镜 db58ef6d 单独应用 intent 得修订 3，关联项仅送 0faa210a 得 409，重读整稿未变。重开共同采用 0faa210a、91083053 两镜 continuity 得修订 4。独立重读林渡「等我，」和眼镜换至右手，初始两镜、首交回执、第三镜留白和未决手持仍在。制备任务 0 到 1，受控分析 1、方向和媒体 0。交付与核对任务列表、分析、方向、媒体和文字请求无增量。未用真实模型或制作媒体，未观测用量未知。未单测跨场多组、新增镜与旧镜混交、替换文件或运行历史。只读为另一窗口未接管，未另测权限账号。
- 从本树隔离 FastAPI TestClient 导出 OpenAPI 并执行 pnpm --dir front run openapi:gen，合并后差异仅 InitialContinuity、DeliveredShotBasis、DesignUpdateRequest 和 DesignUpdateReceipt。pnpm --dir front run typecheck、PlanDesignComparison 组件 ESLint、uv run --frozen pytest -q tests/test_generation_canvas_saved_media.py（8 项）、uv run pylint app（10.00）、git diff --check 通过。合入后复验 typecheck 及交付服务 Pylint。保留既有 Vite CSS 嵌套、动态导入和 Node 弃用提示。
