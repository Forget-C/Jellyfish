# 48: 按设计编写图片提示词

**What to build:** 完整设计默认按规则形成静态画面正文，按位置保存，缺项不转付费调用。（S09a 用户故事 101、103、105、110、111）

**Blocked by:** 05, 32

**Status:** ready-for-agent

**验收边界**　通过真实浏览器、公开接口和隔离资料核对保存及重开，使用 S02a 无模型 V1 的实际业务契约补验边界组合。手动和规则操作无额外模型请求，不发起媒体制作。

**规格对照**　G-01、G-02、G-03

- [ ] 在结构化设计完整时默认按设计编写，逐位置形成可编辑图片正文，重开可见采用的实际设计和制作用途。
- [ ] 同镜分别写起始图、结束图、关键画面及独立图片，按对应时点选构图、造型、光影与状态，起始图不带后续转身。
- [ ] 明确缺项、冲突或能力限制时说明未覆盖位置，可手改或另行选择智能编写，不伪造剧情或用占位文字报成功。
- [ ] 规则编写和默认检查无文本模型请求，不强制建立生成卡、附加视频或自动发起独立审查。

## Comments

### 48 独立复验

05、32 的镜头及图片位置均已集成。沿用已确认的方案 PUT、GET 与真实浏览器，分别发现错位保存、重放错误和界面状态丢失，无法证明真实模型语义或外发费用。无迁移。e6759616f 增加可选 PlanSave.write_prompt 与 PlanRead.position_prompts。如 {"shot_id":"本镜 UUID","approach_id":"主拍法同镜 UUID","position_id":"p-image","purpose":"image","text":"雨中厂门，冷光"}，服务端记录当时位置、镜头和设计依据。旧请求不变。7969cd8c7 的 front/src/pages/aiStudio/designPrompt.ts 复用 S10a 8a8c564d6 同路径规则，兼容独立图片和片段字段。未合入其他会话分支。跨线合并时保留同一函数，重验 S10a 26 和 S09a 48、49。

- 48.1、48.2 公开 PUT 首败 422 extra_forbidden，浏览器初次导航超时，重跑找不到图片提示词正文。修后方案 b077878b、镜头 40c21b31 修订 11，清晨空厂固定全景，4/4 位置按要求生成可编辑草稿，只有结束图带汽笛后转身，分别加晨光后保存，回执、GET 和重开一致。核对了依据中用途，未完整联验多人物造型和光色变化。位置意图、摄影、美术自由文本的时序仍需人工核对。
- 48.3 公开接口拒绝错镜、错拍法、错位置、错用途、外部制作及空白正文。编辑器缺起止状态、摄影方向或设计冲突时保留人工入口。图片位置暂无目标模型能力配置，完整限制、引用和智能切换待联验。
- 48.4 上游身份分析之后任务、画布、分析、导演与媒体调用计数无增量。未跑 MySQL、真实服务或阶段视频正对照。真实费用和语义未验，未观测用量未知。

环境为无 .env 独立树，Python 3.12、Node 25.9.0，backend 下 uv sync --offline --frozen，根目录 pnpm --dir front install --offline --frozen-lockfile。backend 用 tests.simplification_baseline.workload(iter([])) 取 /openapi.json 后写入 front/openapi.json，运行 pnpm --dir front run openapi:gen，仅 PlanSave、PlanRead 和两项正文类型变化。同步 f9853cde5 后 0d44627de 重取解决 OpenAPI 冲突，临时生成客户端忽略空行无差异。backend 下 .venv/bin/python -m pytest --noconftest -q tests/agent_validation/test_plan_still.py tests/directing/test_plan_video.py 12 过，同步后复验 12 过。test_plan_staging.py 沙箱拒绝回环，获准复跑 1 过。uv run pylint app 10.00（同步前）。根目录 pnpm --dir front run typecheck、目标 ESLint 通过。浏览器用 CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python" node front/tests/planShot.browser.mjs --still，37152、38152，合成 SQLite、隔离存储和回环提供方，既有 Vite 警告。

同步后补验。切换制作编辑原会卸载输入框，改为仅禁用。两轮脚本因取消按钮文字间空格定位超时，修正定位后同命令通过。方案 c657c7e3、镜头 79c10846 修订 11，打开和取消新增位置均保留本地草稿，关闭重开显示已保存的四处晨光正文。仅验证当前页面内的切换，不保证关闭后恢复未保存编辑。目标 ESLint、typecheck 复跑通过。已清理六个浏览器目录、临时客户端及本票日志。
