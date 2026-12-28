# 16: 跨场共用形象描述卡

**What to build:** 按制作对象与形象共享描述，同名、同演员或原创对象不误合并，保留本场差异。（S09b 用户故事 24、51、52、53、55）

**Blocked by:** 06

**Status:** ready-for-agent

**验收边界**　按 F809 在真实浏览器经公开 API、隔离后端与数据库使用人工核定成果，核对用户操作、正式回执和独立重读。交付本身不调用模型或发起媒体制作。

**规格对照**　D-01、D-02

- [x] 两场使用同一制作对象同一形象，仅共享一张描述卡。不同形象分别成卡，默认形象也有自己的对应。
- [ ] 用同名不同对象、不同身份共用制作角色、方案原创人物、场所与道具做对照，不按名称、演员、图片或剧情关系合并。
- [x] 两场实际称呼、状态、局部描述和专用参考依据分别可查，不能可靠拆分的描述完整保留，不推断或补写。
- [x] 只纳入本次镜头确实需要的对象与空间。每镜重读能追到正确形象，单纯台词提及不增加出镜对象。

## Comments

- 基点 c458461f2，快进 063ad17ce 后以 bc5a15bac 记录本票实现，a142b8353 合入 08 的 3bda2aab9。首败为两镜正式保存后独立重读人物卡 0 张，期望 4 张。补卡后同名对象触发 422，再补同类重名序号。新增方案原创「守门人」先复现漏卡，现有画面的本场纳入明确独立制作的场级原创对象。条目位置优先采用该位置形象，未指定时采用本场选择，未选形象单列。场级参考仅固定核对依据，不自动选作模型输入。
- 隔离脚本每轮使用独立 MySQL 8.0.39 临时库、文件目录、后端、Worker 与受控端。Chrome 经公开业务 API 准备人工核定样本，从可见界面选第 1、3 场，独立会话重读。合入前 `node front/tests/deliveryScope.browser.mjs --partial` 通过，方案 7261b5f0、画布 035fd190。另跑 `node front/tests/planShot.browser.mjs --first-delivery` 通过，方案 f7226b80、画布 0777ab84 修订 1，工厂场所随镜加入。
- 合入后 `node front/tests/deliveryScope.browser.mjs --increment` 通过。章 e051cfbf、方案 8ab58657 修订 15，回执画布 91559340 修订 1，镜头卡 c0c6ce1a、4d0a78c5。独立重读共 11 卡，两镜的店主与来客共用成年形象 bf3668a6 的 0cab696b，另列少年、默认、同名其他对象、守门人，含空院、仓库3、怀表，不含仅提及者。打开镜头详情核对称呼、湿衣和不可拆分的文字。另一场保留衣服已干与参考 285fef29。文件使用、独立试拍 736eae92 不变。单镜首交画布 af0dac98 后补镜及重放，原卡与依据保持。
- 以上跨场样本准备分析 1 次、媒体 0 次。交付与重读时任务清单及受控调用、分析、专业、媒体、视频提交均无增量。未观测用量未知。未使用真实造型或制作媒体，未验证不同身份共用真实制作角色、演员及图片的 S05b 链，第二项保留待联验。单形象命名、增量手工名称维护及同形象追加见 17。
- 本树 FastAPI 导出后 `pnpm --dir front run openapi:gen`，相对集成只有 DeliveredAppearance 与 DeliveredShotBasis 变化。`pnpm --dir front run typecheck` 通过。`backend/.venv/bin/python -m pytest -q` 在 backend 下运行 test_tenant_access、test_tenant_requests、test_tenant_writes，15 通过、2 跳过。保留既有 Vite 动态导入与 Node 弃用警告。
- `uv run --offline --frozen pylint app` 10.00/10，`git diff --check` 通过。
