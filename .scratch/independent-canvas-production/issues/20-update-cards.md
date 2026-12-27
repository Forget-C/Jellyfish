# 20: 自动配置原位更新

**What to build:** 只更新未改或改回的相关配置，保护正文和额外尝试。（S10a 用户故事 29、38）

**Blocked by:** 18

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开编辑、保存及预检入口验证，使用隔离 MySQL、文件存储和已核实的模型能力。对照有效输入与诊断，确定性操作不调用模型。

**规格对照**　C-08

- [ ] 对未改、只改正文、配置改回原值三类卡主动更新，均按上次自动应用值核对本次相关配置并在原卡生效。
- [ ] 仅更新计划指向的模型、时长、画幅及关联参考等实际变化项，不改正文、无关参数、额外尝试、历史和布局。
- [ ] 手改或依据不足可能覆盖输入时保留现值，明确需核对。无冲突的独立卡继续处理。
- [ ] 重开再次更新无重复变更，更新配置不重做规划、不编写提示词、不发起制作。

## Comments

沿用 18、19 已确认的浏览器编辑、公开保存、重开及预检。核对自动应用依据、正文、额外尝试、配置冲突与非制作调用，不证明真实费用、语义和提供方实收。

首败为自动建卡保存后 applied_video.config.seconds 读到 undefined，预期 5。独立契约提交 05cf5ddfd 在 backend/app/schemas/generation_canvas.py 增加可选 ShotProduction.applied_video 和 ShotVideoPlan.first_frame。例为 {"model_id":"planning-frame","config":{"seconds":5},"first_frame":{"card_id":"photo","file_id":"sample"}}。首帧沿用 ShotExternalSource。旧文档可缺省，缺少依据时不自动覆盖。前端同步 front/openapi.json、front/src/services/generated/index.ts 与 models 下 AppliedVideoConfig、ShotProduction、ShotVideoPlan，结构比较仅此三项。无迁移。合并后复验保存重读与旧文档缺省，其他编辑方保留字段，不能用于授权。

首轮 Chrome 1440×900 画布 bcd4488b80f452e197084a8eb3e9e139 验证同镜未改、只改正文并指定无关种子、改回原值三卡由 5 秒原位更新为 8 秒。手改模型、额外尝试保持原样，原卡预检正文不变。重开可更新 0 张，确认禁用。空文件身份保存返回 422。未单独核对已有媒体历史、窄屏与主题。整组冲突采用与撤销由 21 跟进。

复跑沿用 18 的独立 Chrome、Node 24、ffmpeg 和文件目录，确认 19314 与 18314 空闲。MySQL 8.0.39 临时容器仅绑定回环随机端口，新建 jellyfish_check_s10a20_ 加随机后缀空库。设置 CANVAS_BROWSER_DATABASE_URL 为该库 mysql+aiomysql 地址，CANVAS_TEST_PYTHON 指向隔离解释器，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 node front/tests/shotPlanning.browser.mjs。另在 backend 使用隔离解释器运行 python -m pytest -q tests/test_generation_canvas_shot_productions.py，18 通过 2 跳过。跳过不计验收。

同步 c75503fb7 后画布 c4332adbc3a2503bb2a53c2d67713ac9 通过全脚本及新增换模、画幅和首帧验证。已有规划指定 planning-frame、auto 和 photo，更新后原卡保持身份且首帧输出身份与已确认的备选一致。另一个位置的同卡文件身份不匹配，显示来源已变化并原样保留。文字、验收和媒体调用为空。临时容器已退出自动移除。pnpm --dir front run typecheck 与五个变更组件的 ESLint 通过。保留原始状态与清单。
