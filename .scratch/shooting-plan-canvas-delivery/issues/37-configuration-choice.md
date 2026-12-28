# 37: 人工配置与多卡取舍

**What to build:** 按一张卡的相关配置整体决定保留或采用，保护试验卡，不拼接互斥配置。（S09b 用户故事 67、68、77、80、81、82、83）

**Blocked by:** 30, 34, 36

**Status:** ready-for-agent

**验收边界**　真实浏览器经公开 API、隔离后端、数据库及文件存储使用核定成果，核对前后真实对应、输入、历史与使用关系。交付零模型和媒体生成请求，供应商制作实收另验。

**规格对照**　E-05、G-01、G-02

- [x] 同位置有多张试验卡时，明确只对本次承担制作的目标比较模型、画幅、时长、模式和适用参考，歧义由人选。
- [x] 按单卡本次相关配置整体提供保留当前或采用新配置，展示具体差异，不自动混合互斥参数。
- [x] 保留人工配置后条件未变不再要求同一确认，仍可查看差异。人工值不记作自动应用值，再变更时重新核对。
- [x] 其他独立无冲突卡可先更新，未选尝试、既有正文、历史输入与素材不变。确认冲突不授权制作。

## Comments

- 基点 dd5d27129，0dcd23e64 合入 31 至 395b0ebf8，90475893b 合入 47 至 ffaff77f5。6d780e846 先复现同位置两张生成卡时等待「本次制作目标」4 秒超时。91ecf7632 接入 S03 TextComparison，在本次位置显式选卡和预览整卡取舍。保留快照单独记取舍版本，实际应用值按卡核对。扩验试验卡首次采用规划参考发现原图卡重复，11 张而期望 10 张，改为复用原图并保留候选连接。
- 每轮用 bash /private/tmp/s09b37.sh front/tests/planShot.browser.mjs 加对应参数，启动隔离 MySQL 8.0.39、文件目录、后端、Worker、受控端与真实浏览器。合入 47 后 --resolve-config（37537/38537）通过。人工核定章 f3b08e52、方案 ad7952bb 修订 9、依据 d988b96a、镜 c2b1d414、画布 7429318f、镜卡 60cec69f。位置 ec8f418d 原卡 07ee6a4b 手调正文与种子后，修订 3 只改 5→8 秒。加入试验卡后明确选原卡，修订 4 保留 6 秒，kept 有值且 applied 为空，独立会话重读配置和画布，重开默认折叠。改 7 秒后重选，修订 6 采用 5 秒，上次应用仍为 8 秒。
- 方案修订 12 改为 8 秒，明确选 032a566b，画布修订 7 该卡由 story-video-model 竖屏文生视频切至 other-video 横屏参考图模式，原图 4e8f7b26 的文件使用 3→4，卡片仍 10 张。独立读者逐卡核对未选尝试、正文、种子、绑定、方案和初始回执，运行历史为空。取舍重放均 409。制备任务 1、分析 1、媒体 0，交付及取舍阶段任务、受控文字、检查、分析、专业、媒体及视频提交无新增。
- --update-config（37536/38536）复跑 36 通过。章 f906dbd7、方案 88ede028、画布 f12c5374，第一轮 5→8 秒，手改为 6 后自动请求 409，改回 8 后可直接采用 5 秒，转移归属后两卡自动请求均 409。
- 隔离 FastAPI TestClient 导出并运行 pnpm --dir front run openapi:gen，保持原文件末尾格式，仅 VideoConfigChange、VideoConfigRequest、VideoConfigReceipt 变化。pnpm --dir front run typecheck、PlanDesignComparison.tsx ESLint 和 git diff codex-s09b-canvas-delivery --check 通过。uv run --offline --frozen pylint app 首报 R0916，拆开允许动作判断后全量 10.00/10。
- 未接真实模型或制作媒体，供应商实收、费用、未观测用量和模型质量未知。未验有运行历史的同一画布、删除正文引用的替换、备选拍法或同时跨卡批量应用。涉及正文绑定、编辑原片或设计素材的参考替换由服务拒绝。保留既有 CSS 嵌套、动态导入及 Node 弃用提示。
- uv run --offline --frozen pytest -q tests/test_generation_canvas_saved_media.py tests/test_tenant_access.py tests/test_tenant_requests.py tests/test_tenant_writes.py 最终 23 通过，2 跳过。
