# 50: 两类正文的素材指向

**What to build:** 图片与视频正文分别绑定明确素材，核对用途、位置、代号及引用顺序。（S09a 用户故事 94、96、99、107、110、111）

**Blocked by:** 46, 48, 49

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-05、G-01

- [ ] 用同一镜头分别为图片与两段视频指定素材，逐位置查看正文对应的来源、用途、顺序和实际适用参数。
- [ ] 同图不同作用保留各自指向，显示代号重排后仍可定位实际成员，文字、图名或相同序号不代替引用。
- [ ] 输入无效来源、重复歧义或范围外素材时说明首处错误，其他已成立的正文和配置不变。
- [ ] 保存重开后可分别编辑两类正文并查核引用，接收卡代号及真实供应商转换不提前固化。

## Comments

### 50 方案正文的素材指向

依赖 46、48、49 已在 da9b8d3c1。按故事 94、96、99、107、110、111 与 F-05、G-01 复用公开 PUT、独立 GET 和真实浏览器，检查越界、错绑、保存与重开。限定手动及规则样本，不替智能批量编写、画布接收、供应商转换或阶段视频正对照签收。

- 50.1 通过。浏览器首次等待“翻窗背影”勾选超时。9dfac1e9c 前的合成章 a3a98ee7、方案 6cef22f8、镜 8445a189 修订 10，独立图选翻窗背影，0–7 秒依次选翻窗背影、正面体态，7–12 秒只选正面体态。视频按 8、5 秒展示当前模式、模型、比例和分辨率，文字视频模式明确仅作正文依据。图片位置尚无目标模型参数。
- 50.2 通过。V1 首次样本构造重复传 purpose，修正后首个业务失败为 422 拒绝 references。c07f2f270 增加可选有序列表，例为 references=[{participant_id:"left", object_id:"script:lin", source:"shot", file_id:上传原件编号, purpose:"主体"}]，片段加 span_id。沿用固定图片字段和本镜有效来源，按勾选次序保存，省略或空列表表示无引用。同图不同成员与作用、同名倒序后改正文、重放和重读通过，显示代号不持久化。
- 50.3 通过。最初重复项错误返回 200。修后重复、范围外成员、错原件、错用途、错来源、错片段均 422 定位第 2 项，整份方案重读不变。正文仅依据当前镜头绑定，既有绑定撤回后提示重选，不额外登记历史文件使用。
- 50.4 通过。桌面与 375px 重开核对四处选中项和三段正文，重开后分别修改图、视频文字，逐位置核对原引用与其余正文不变。准备阶段后无额外模型、媒体、任务或画布增量。真实语义、费用未验，未观测用量未知，未跑 MySQL。

无 .env 票树，Node 24.22.1，pnpm 10.34.10，backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/{test_plan_staging,test_plan_margin,test_plan_still}.py tests/directing/test_plan_video.py 分组 1+14 过，pylint 三个变动生产模块 10。tests.simplification_baseline.workload(iter([])) 的 client.get('/openapi.json') 完成写入 front/openapi.json 再 pnpm --dir front run openapi:gen。初版同名 PromptReference 影响画布，改 PositionPromptImage 后仅新增该类型并改变 PositionPrompt 和 PositionPromptRead，保留无关空行。根目录 pnpm --dir front run typecheck、pnpm --dir front exec eslint src/pages/aiStudio/chapter/components/{PromptImages,VideoPrompt,ShotStill}.tsx 通过。37150、38150 空闲下 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --references。既有 Vite 警告。

同步 63369e842 后 695c1a14f 重新获取隔离契约，临时生成客户端 diff -qr -B 一致。typecheck、test_plan_staging.py 和 test_plan_margin.py 共 3 测试通过，--references 章 d802205f、方案 aee75593、镜 d139bae6 修订 10 再过。回环服务结束，已清理四个合成浏览器目录与临时客户端。全量回归由阶段统一协调。

同步 f36757ed4 后重取契约，仅前述三项差异，临时生成客户端 diff -qr -B 一致。视频正文旁另列 43 的实际输入顺序、用途、处理和成员，不将正文引用自动升级为模型输入。含 VideoImages.tsx 的目标 ESLint 和 typecheck 过。--references 章 fb127ea7、方案 f2315d9a、镜 a30290a2 修订 10，--uses 37143、38143 章 54c36594、方案 20f67b47、镜 dcb3d028 修订 6 皆过，两组分别验证正文和视频输入，未跑真实模型。临时客户端和两组浏览器目录已清理。
