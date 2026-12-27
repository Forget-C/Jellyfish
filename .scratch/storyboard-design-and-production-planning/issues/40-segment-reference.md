# 40: 片段替身与局部换图

**What to build:** 只给指定动作片段换人换图，重开后本镜其他位置及本场默认仍在。（S09a 用户故事 34、78、91、92、100）

**Blocked by:** 33, 39

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　F-01、F-02、F-08

- [ ] 同镜递出、接住和翻窗分别指明参与者，在指定翻窗片段使用替身和局部参考，能追到具体动作、承担时间与成员。
- [ ] 分别验证片段明确选图、明确不用和未指定，只有仍适用时才沿用镜头或场内决定，候选多解不自动混用。
- [ ] 换图后重开，其他动作、本场默认、同名另一参与者和前后片段保持不变，局部修改不向上同步。
- [ ] 按实际原件对照新增、替换和解除的具体用途，其他合法使用保持保护，取消选择不新增正式使用。

## Comments

### S09a 独立树 37da1d36c，部分验收

33 与 39 已在起点。9b9e47542 新增 ShotPlayer.spans、ActionSpan 和 FilePlanLocation.span_id，例为 {"id":"f126d227-a55b-47bb-94c0-dcb2fb425401","action":"翻窗","start_seconds":2,"end_seconds":3,"performer":"替身甲","reference":"none"}。沿用 39 的 PlayerImage，片段内 source=shot 表示该段手选。旧方案省略空列表，无迁移。0f6e943ba 按镜头、参与者、片段定位原件。

1. 人工调度样本通过。浏览器同镜两位林渡交接怀表，左侧翻窗 2 至 4 秒，保存、独立 GET 及重开见替身甲和翻窗背影。首轮章节加载 15 秒超时，重跑缺新增动作片段按钮，修后章 36ae1046、方案 bb9b0405、镜 8291b526 修订 2 通过。片段使用镜内时间和独立编号，未绑定视频拍法位置。替身为文字说明，S05b-60、61 真实人选、套别与原件成员待联验。
2. 部分通过。API 首败 spans 422，修后重叠仍 200，补校验后重复编号、重叠、越界、空动作、失效原件均拒绝。片段手选、none、未指定分开重读。沿用仅供界面核对，本场图须显式固定，替身不自动套用。多解不自动取图，未实测多套造型和后续编写。
3. API 样本通过。左侧前段递出、后段落地不用、右侧既有固定图、本场原件、左侧本镜选图在替换和撤销时不变。浏览器未单独走不同原件间的替换。
4. API 样本通过。文件位置逐项核对翻窗背影与体态用途，替换后另一原件位置数由 2 到 3，解除回 2，原图剩余使用仍阻止删除。浏览器草稿尚未保存时文件位置为空。未专项实测并发删除，文件保护全量回归留阶段协调。

无 .env 票树，Python 3.12.7、Node 25.9.0、pnpm 10.34.10。backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 以 tests.simplification_baseline.workload(iter([])) 从隔离 /openapi.json 获取成功后写入 front/openapi.json，根目录 pnpm --dir front run openapi:gen，去除生成器额外空行，深比较仅上述三项变化。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_staging.py 1 过。根目录空闲 37140、38140 执行 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --spans。隔离 SQLite、内存原件、受控请求仅建样本一次，任务、画布与媒体请求计数无增量，视频正对照另验。未跑 MySQL、真实模型，真实语义与费用未验，未观测用量未知。

99dd0222f 增加浏览器未指定时显示沿用本镜、填写替身后不再沿用的断言，章 25e75a41、方案 ffbe2b5a、镜 956ab2b5 修订 2 通过。pnpm --dir front run typecheck 和 ShotStagingFields.tsx ESLint 通过。Vite 原警告仍在，四份浏览器临时目录、进程已清理。自动审批拒绝将最新集成分支合入本票树，理由为可能引入其他会话成果。尚需合并代理在集成树保留 --spans 与 --alternative 两套端口，重新取契约、生成客户端并交叉复验。

backend 下 .venv/bin/python -m pylint app --persistent=no 首轮 E1101 把 staging 当作 FieldInfo，改用同文件的 Annotated 写法，单模块及全应用复验 10.00。重新 GET /openapi.json 字节一致，test_plan_staging.py 复验 1 过。

### 集成复验

5500717e5 合入 9771423d9。保留 --spans 和 --alternative 独立端口。按上述隔离 workload 重取契约，仅 ShotPlayer、ActionSpan、FilePlanLocation 变化。临时重生成客户端忽略空行无差异，前端 typecheck、ShotStagingFields.tsx ESLint 通过。

集成树无 .env 的 backend 用相同锁定环境运行 `python -m pytest --noconftest -q tests/agent_validation/test_plan_{staging,alternative,split,still}.py tests/agent_validation/test_shooting_recovery.py::test_reference_and_suggestion`，13 过。上述浏览器入口 --spans 章 5a7cb69b、方案 e68ee278、镜 fb8eebd9 修订 2，--alternative 章 ee830946、方案 48a2980f、镜 97b207ac 修订 9，分别通过。未验同一方案组合，S05b 双来源与并发删除仍待联验。
