# 08: 具体参与者与造型

**What to build:** 同人多形象逐个保存造型、动作及可见要求，区分对白提及。（S10a 用户故事 21、25）

**Blocked by:** 04

**Status:** ready-for-agent

**验收边界**　在真实浏览器经公开 API、隔离 MySQL 和文件存储操作。用可辨认的合成文件核对来源、具体用途、权限及保存后重读，新使用生效即受保护。

**规格对照**　B-04

- [ ] 为同一场同一身份的两种造型及替身分别维护具体参与者、位置、装束、持物和可见可听要求。
- [ ] 分别指定不同用途的参考，重开能对应到各自参与者。只在对白里出现的人不自动进入出镜范围。
- [ ] 背影可明确指定正面照，画面安排与不得露脸要求冲突时提示核对，不自行撤图。未知信息保留未知。
- [ ] 只修改一位参与者时其余安排不变，不调用模型重判身份，不回写故事或项目资料。

## Comments

S10a 复用 04 已确认的 Chrome、公开 API、隔离 MySQL 与临时文件存储边界。最初 PUT 因镜头未接收 participants 返回 422。契约 a1c9a6081 保留原有对象绑定，空安排省略。可选参与者示例 `{participant_id: "one", identity: "林渡", look: "青年", references: [{card_id: "red", file_id: "文件标识", purpose: "造型"}]}`。无迁移。按本工作树 FastAPI app.openapi() 直接导出并生成客户端，合并 37 后复核仅 ShotDesignCard、ShotParticipant、ShotParticipantReference 三个模型变化。

- 合成夹具直接给命名图片卡指定文件被拒，改为上传红蓝 PNG 并从图片内容卡建立正式来源。界面首败为没有「1 林渡 · 青年」入口。Chrome 画布 44439092cbe65298bf67014a880ad9b4 通过两种造型与替身、参考用途和不得露脸提示、重开后仅改替身持物、只读重开及对白提及不扩展参与者。重复身份与不存在的图片返回 422，两份下载字节和上传一致，移除上传保留均返回 409。文本、媒体、验收调用均为零。
- 复跑使用 Node 24、Chrome、MySQL 8.0.39 空库，预留 19308、18308，设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL 指向隔离环境，库名前缀 jellyfish_check_s10a08_，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，运行 `node front/tests/shotParticipants.browser.mjs`。
- 当前只按明确的中文正脸安排及不得露脸词句提示，不作模型判断。未验证所有表达、正式演员或定妆照交付、旧绑定变更、跨画布复制恢复、实际模型收图、多配色窄屏布局。图片文件保护复用来源卡，未单独验证新的造型资产保护链。
- 补测复制菜单误放行，修复后画布 dfc236351ec75edebbde9fad0be5b627 完整重跑通过。复制受限，删除使用中的命名图片卡提示先移除参与者参考。前端 typecheck、canvasOperations 15 项及后端 Pylint 10/10 通过。
