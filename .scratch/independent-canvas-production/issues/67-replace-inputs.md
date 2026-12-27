# 67: 换片并指定更新参考

**What to build:** 默认保留后段，主动核对指定用法后组合应用和撤销，动态关系仍按原指定。（S10a 用户故事 95、111、149）

**Blocked by:** 65

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　H-04、H-05

- [ ] 同一前段在两个后段作为固定参考，另有指定动态来源。普通换片只改该位置选择，三处实际输入保持。
- [ ] 选择同时更新其中一个后段，预览选片及该引用的变更、当前权限与兼容条件，未选位置不跟随。
- [ ] 确认后相关项共同生效，依据变化时先核对，无部分覆盖。整体撤销、重做和重开时文件使用一并恢复。
- [ ] 动态关系仍跟随先前指定的来源，组合操作不启动编写、重拍或验收。

## Comments

S10a 部分验证。复用 65 的固定选帧与动态末帧。公开边界为真实 Chromium、画布读写及文件用途 API、运行和预检、独立 MySQL、隔离媒体目录和实际 Worker。只核对画布选片会漏掉下游实际输入变化，只查预检又会漏掉撤销后的文件用途。重放按 64 的隔离步骤运行 `node front/tests/shotHandoff.browser.mjs`。同一图给 after 和 another 作固定首帧，follow 明确绑定当前输出的末帧处理卡。

- 58316f60f 首轮画布 d0bc3779602e5c3cae650917276b2292 在前段首轮完成后紧接着 POST 第二轮 /runs 返回 HTTP 500。MySQL 1213 路径为 runs.submit → runtime.submit → events.event_head，在 SELECT generation_canvas_event_heads … FOR UPDATE 等锁。与 51 同受理路径，自动取帧完成时 task_service 的 CANVAS_MEDIA_PROCESSING 分支绕过了普通画布任务的锁序。首轮未留 InnoDB 对端事务快照。诊断时曾等待首轮末帧可用再提交，7f60ce2be 将终态事件与 51 共用先锁画布再锁事件头的顺序，已撤掉该等待，恢复紧邻提交。未做并发压力保证。
- 成果抽屉遮挡撤销，按实际路径先收起抽屉。首个功能失败为“同时更新参考”4 秒未出现。实现后组合首次写入通过，撤销后却仍是新选片，核对发现没有新的 PUT。自动整理连线和输入顺序另占了一次历史，现用同一画布整理逻辑在本次编辑完成。取帧失败或本地核对依据失效时不写入部分选片。
- fa8f2f289 已同步 e00e7d03d，前端 typecheck 和浏览器旅程通过。画布 0708c055ac0259f1bb9d2277221a7245 普通换片三处预检输入均未变。组合替换中，after 由 a0aeb5110a798f0b94bf10c4d72b1e07 的绿色帧切至 ac6d06275297b784661adfe5e8f2a720 的第 7000 毫秒白色帧（fdfdfd）。another 保留绿色，follow 保留青色 c8946b4a53ea412081538572b4d00a60。一次撤销和重做分别核对保存回执、重读文档、两处 first_frame 文件用途和三处预检，重开仍一致，运行数保持六条。保留 Vite CSS、动态导入和 Node 弃用警告。
- 目前覆盖视频换片时指定一个固定选帧首帧。未验收其他用途、多处同时勾选、删除拦截、撤权与跨端竞争、媒体准备成功后保存冲突的孤立文件、编写和验收各自副作用、真实费用和模型效果。无公开契约或迁移变更。
- 后端运行 `uv run pytest -q --tb=short tests/test_generation_canvas_{processing,audio_processing,video,runs}.py -k 'not mysql'`，131 通过、2 失败、12 未选。改动前 e00e7d03d 归档同样复现 processing.py 第 252、263 行的两条动态来源断言。原用例改时长后仍期待新视频发布，与 48 规则冲突。现在先核对改时长后成功仅入历史、下游保持红帧，再恢复时长另行提交并核对原有发布及冻结输入断言。单跑 `pytest -q tests/test_generation_canvas_processing.py -k published_video_updates_frame` 两条通过，11 未选。全应用 `uv run pylint app` 和 git diff --check 通过。并发锁验证依赖上述 MySQL 浏览器回归，未在本票执行全量后端。
