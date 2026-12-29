# 79: 撤镜和重要引用保护

**What to build:** 逐项核对撤镜、删卡和解除重要引用的影响，保留其他使用、历史与原件。（S11 用户故事 60、109）

**Blocked by:** 24, 36

**Status:** ready-for-agent

**规格对照**　K-04

**验收边界**　从真实画布和文件业务入口经公开 API、隔离 MySQL 及文件存储独立核对。仅验证使用、授权及交接，永久删除与实际释放由 S12b 验证。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [ ] 分别要求撤镜、删卡及解除重要引用，列出影响位置、正在使用的其他拍法与任务，不能靠普通自动审批越过业务确认。
- [ ] 取消后保持原状，明确核准后仅按原业务处理有效范围，其他使用、历史和文件原件保留，不自行取消任务。
- [ ] 区分编辑撤销、移除项目归属及永久删除。对既有不可用原件给出缺项，撤销不能恢复已合法删除文件，不实际执行永久删除。

## Comments

从 823eb1861 核对 24 的自动审批拒绝、36 的主动移除及重开，沿用各自未签条件。K-04 公开助手预演、决定及业务重读首败是删卡仅显示「0 条相邻连接 · 0 个编组」。现列明目标、制作位置及解除引用时的其他同源采用，选区外不列身份。制作归属和同源采用计入影响指纹，旧预演需重新核对。已交付镜卡依据 fixed_source.shot_basis 保护，回配对方案原撤下入口核对，不代办撤镜。编辑范围提示区分取消任务、项目归属、原件及撤销限制。未新增任务读写、公共模型、迁移或 OpenAPI 字段。S01b 沿原轮次、审批组和修订查回，业务判断不读取 Trace。

在无业务 .env 的独立树 backend 下以同版只读解释器、合成数据、本地受控 HTTP 响应和隔离存储运行下列命令。16 通过。环境无 uv，python -m pylint app 得 10.00/10，git diff --check 通过。

```sh
python -m pytest -q tests/test_canvas_assistant_edit_api.py tests/test_generation_canvas_saved_media.py tests/test_generation_canvas_shot_productions.py tests/test_generation_canvas_check_cancellation.py -k 'auto_approval_follows or shared_fixed_file or shot_selection_protects or other_shot_reuses or save_preserves_accepted or preview_operations'
```

另用回环 33579 的一次性 MySQL 8.0.39，每项独立 jellyfish_check_s11_i79_ 前缀空库，Base.metadata.create_all 预建表，设置 JELLYFISH_TEST_MYSQL_URL。通过 pytest_generate_tests 为以下用例单独参数化 canvas_client 为 mysql（indirect=True）。首轮参数次序写反，未收集到用例。改为 mysql-delete、mysql-release、mysql-release-selection 后，test_auto_approval_follows_user_words_and_preserves_conflicts 三项通过。先拒绝后修订不变、明确申请自动审批 409、人工决定后只去掉目标及直接归属，另一张卡的引用和两条候选连接保留。test_shot_selection_protects_each_arrangement_after_external_card_removed[mysql] 另库通过，文件用途 5 → 4 → 3，非法替换均未改其他拍法。临时容器已停止。上述四项与 16 项重叠。

三条均部分。仍缺从助手办理配对撤镜的实测、正在使用的任务逐项列示、跨拍法及文件历史与上述助手批准的同链对照、既有不可用原件缺项和撤销复验。联合复验从 node front/tests/deliveryScope.browser.mjs --inflight 的业务撤下场景及助手自动审批入口接续。未执行永久删除，不代签 S12b。
