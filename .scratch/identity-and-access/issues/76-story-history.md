# 76: S04a 权限补验

**What to build:** 沿第 29、34 票重验路径、导航、失效目标和撤权恢复。（S02d 用户故事 26、27、30、33、139、140）

**Blocked by:** 22

**Status:** ready-for-agent

**交付范围**　G 集成。

**验收边界**　复用 S04a 第 29、34 票原条件，经统一策略、真实公开查询与浏览器导航补充对照。

- [x] 第 29 票以同名对象、受限中间身份、撤回支持及旧游标核对路径、反查、计数与错误。区分无权、无匹配、触限、失效和恢复，独立合法路径仍成立。
- [x] 第 34 票覆盖稳定入口、往返、改项目、未存输入、失效或移除目标、窄屏、键盘及多窗口。撤权不泄露信息，恢复后从有权入口继续，不按同名跳转。
- [x] 分别记录既有 StoryAccess 对照和经统一身份的新增证据，含版本、主体、触发点、观察与剩余限制。不改原票结果，不宣称已验证真实账号。

## Comments

### S04a 原证据和本次版本

[29](../../project-story-materials/issues/29-restricted-and-stale-paths.md) 和 [34](../../project-story-materials/issues/34-navigation-and-edit-protection.md) 保留原记录。S04a 使用 StoryAccess 和按项目切换的浏览器装配，原始未实测结论、后补结果均不变。本次以 `437eec6ca` 的业务代码和本票补充旅程验证。专用 MySQL 8.0.39 使用 READ COMMITTED，后端空库迁移至 `65f08ac23dc9`，各条 Chromium 旅程分别使用新库、本地媒体目录和浏览器配置。

### 第 29 票

- 独立 MySQL 的 44 项通过。默认 default/admin 从公开 API 准备两项目同名及空格变体，跨项目按编号查身份、反查、路径、依据均为 404，错项目续页为 409。统一项目策略下，读者可取原页和旧选择，撤权为 403、暂不可核实为 503，错误响应无节点、依据或计数，恢复后重新查得结果。
- 同一剧情年份的两条路径与直接读取、局部图对照。受限中间身份仅在既有图读取协议下传入，路径、共同邻居、反查均只剩合法的一条。撤回身份或关系支持后，原游标失效，独立路径仍可查。撤回结束年后另一条仅列时间未明，补回后恢复原两条。无匹配、扫描触限和反证、人工排除分别复验。未新增客户端节点权限参数。
- 先用原默认绑定跑通 storyWithdrawal，追加读者断言时未启用受控身份，当前用户仍为 admin，断言失败。仅在该隔离旅程启用既有 CHAPTER_IDENTITY_TEST 后复验通过。default/reader 在 390px 通过原编号定位，能查路径和依据，移除预演为 403。同一读者被撤去项目权限后查路径和依据均为 403，切至 other/reader 均为 404，响应不含姓名、聘书或计数。切回获准的 default/reader 后，原链接可定位，路径和依据与前值相等，受控模型调用记录为空。

### 第 34 票

- storyNavigation 由默认主体经统一权限策略核对。稳定入口、键盘翻页、历史往返、焦点及滚动恢复、切换项目、同名对象不替代、未存编辑取消或放弃均通过。390px 触屏另一窗口先保存，旧窗口冲突仍保留本机输入。受控拒绝故事资料后，保存及取依据均为 403，两窗口隐藏名单、编辑器、依据及待核对数，另一项目仍可读。恢复后键盘重试，原值、版本和依据未被拒绝的提交改写。
- 合并旧号显示去向，拆分未定列出记录，移除和断网分别提示，恢复后可重试。storySearch、storyRemoval、storyQueue、storyInvestigate 通过，含 G6 图谱、路径、共同联系与分页。未验证真实账号、生产数据、S06d 新增入口或完整布局矩阵。

### 复验入口

- 在 backend 为专用空库设置 JELLYFISH_TEST_MYSQL_URL，执行 `uv run --no-sync python -m tests.isolated_mysql migrate` 和 `uv run --no-sync python -m tests.isolated_mysql pytest -q tests/test_{story_visibility,story_withdrawal,local_graph,story_identities,relation_query,relation_paths,story_reviews,story_evidence,project_relations}_mysql.py`。
- 在 front 每次给 CANVAS_BROWSER_DATABASE_URL 分配不同的专用空库，CANVAS_TEST_PYTHON 指向测试解释器，CANVAS_BROWSER_MYSQL_STARTUP_MS=120000，逐一运行 `node tests/story<名称>.mysql.mjs`。名称为 Navigation、Withdrawal、Search、Removal、Queue、Investigate。本次只在运行副本中替换端口为 27621/27622 和 27631/27632。前端 `pnpm --dir front run typecheck` 通过。
- 额外运行 Node 24.22.1 的 `pnpm --dir front run test:unit`，首次沙箱不允许监听端口和启动浏览器。放开本轮隔离回环和浏览器后复验，仍有 2 项失败。localeResources.test.mjs 的章节编辑器缺少 6 项英文，workspaceContext.test.mjs 的最近画布断言收到 null。与本票故事资料无关，交给 79 修复并全量复验。
