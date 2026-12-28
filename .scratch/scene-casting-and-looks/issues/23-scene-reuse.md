# 23: 同一形象跨场异图

**What to build:** 让同一形象在另一场改用不同图片或套别，重开后各场独立。（S05b 用户故事 45、50、51、53、55、58、71）

**Blocked by:** 21

**Status:** ready-for-agent

**验收边界**　通过真实浏览器与公开 API，使用合成项目、隔离后端、MySQL 和文件存储。核对用户操作、正式回执及独立重读。常规选择、查看和保存不发起生成。

**规格对照**　C-04、C-05

- [x] 同一制作对象在两场复用一个形象，分别选不同图片，再在其中一场改用另一适用套别。
- [x] 重新打开两场，对照成员、原件、角色、用途、适用位置及共享描述。仅改参考不复制形象或覆盖另一场。
- [x] 显著造型差异可建议分开，是否另建形象由制作者决定。保留同一形象时亦能分别核对两场用图。
- [x] 重排拍摄顺序后重新读取，实际用图不随列表位置或最近选择变化，仍在用的文件持续保护。

## Comments

### 23 两场共用护士形象，分别选图

起点 `f7a1e69ba`。复用 16 的出镜用图和 21 的方案形象。带入时若形象来源与所选套别不一致或无来源，提示制作者判断造型差异，可另建或继续复用。不推断图片内容，不自动拆分。未改后端、契约或下游制作输入。

证据目录 `/private/tmp/jellyfish-s05b-evidence/23`。Node 24.22.1、Chrome、独立回环 MySQL 9.0 空库、隔离后端、实际 Worker、本地文件与 ffmpeg 合成 PNG。用 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL（库名前缀 jellyfish_check_s05b_t23）、CANVAS_BROWSER_MYSQL_STARTUP_MS=90000、独立 JELLYFISH_BROWSER_OUTPUT，根目录运行 `node front/tests/sceneCharacter.mysql.mjs --look-photo --bring-look --cross-look`。

- run_4Uv3eC 首轮已验证同形象不同图，换晚宴时未出现建议。run_DBmfmE 补提示后通过。两轮均留存 controls.json、backend.log、runtime.log 和 receipts.jsonl。前置身份分析一次，选用阶段分析、导演及媒体调用增量为零。
- 方案 242b2f28 修订 3 至 7，正式回执与独立读取 5/5 一致。角色 8434f168、对象 script:n 共用形象 f1fcab87 和“蓝色工装”。s1/p1/i1 工装第二张右侧面 6ff74b53、原件 3a098f7a、“递水姿势”。s2/p5/i3 先选工装第三张 b7a8bc09、“回头侧面”，切换到晚宴时尝试另建后明确复用，保存成员 34c1375e、原件 7124d0e1、“晚宴回头”。原第三张方案位置清空。
- 将第二场排至第一，重开两场选中图片与用途仍一致。两张在用图删除均返回 409，项目文件位置准确，下载字节与合成原件相同。见 reuse.png、scene-1.png、scene-2.png。仅覆盖 C-04、C-05 跨场分支，未复演同场两位林渡、真实设备或生成质量。
- 沿用 21 已记录的 look_id 字符串序列化警告，未观察到读取偏差。
- 核对形象来源时改用已有 SharedLookRead。前端 typecheck、BringPlanLook ESLint 和 git diff --check 通过。
