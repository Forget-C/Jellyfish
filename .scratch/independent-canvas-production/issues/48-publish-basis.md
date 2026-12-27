# 48: 按实际依据发布

**What to build:** 图片视频均复核有效输入，实质变化只留历史，改回或无关变化允许发布。（S10a 用户故事 18、71、84、85、105）

**Blocked by:** 31, 37

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker，使用本地受控提供方。逐卡比对预检、适配后实收、运行回执、实际文件及重开结果。

**规格对照**　F-06、F-07

- [ ] 分别在图片和视频执行期间移动、改名、改变未进入输入的设计、修改后改回原值。发布前有效依据和资格仍一致时正常发布。
- [ ] 分别改变实际展开正文、素材内容、参考顺序或用途、模型及有效参数，完成结果只留历史，保留受理时真实输入并说明差异。
- [ ] 历史成果可按权限预览或固定使用，不替换当前输出或刷新跟随当前输出的关系。取消、失权、过期及删卡后不得迟到写入。
- [ ] 核对原输出与历史的完整结果位置和顺序，已有选片不随发布改变。

## Comments

S10a 部分验证，保留原验收项。31、37 提供预检与受理时依据。复用公开 HTTP、实际 Worker、受控提供方实收、下载和浏览器重开边界，不能证明真实语义、费用或未观测用量。视频在改时长后仍写当前输出，SQLite 两例首败均为 current_output_updated=true。9ed5975e3 统一图片、视频发布前的文档锁及依据复核，保留视频文件检查，未改变请求和响应结构，无迁移。

- backend 下对 test_generation_canvas_video.py、test_generation_canvas_images.py、test_generation_canvas_video_recovery.py 运行 pytest -q -k 'not mysql'，首轮修后 105 通过，Alembic 两条 path_separator 警告。新增改名、改回时测试先误传 name 导致 422，改为 display_titles 后目标两例通过，改正 card: 前缀后两例再次通过。
- 临时 MySQL 8.0.39 空库 jellyfish_check_s10a48_随机后缀，指定 JELLYFISH_TEST_MYSQL_URL，依次 python -m tests.isolated_mysql migrate 和 python -m tests.isolated_mysql pytest -q tests/test_generation_canvas_video.py tests/test_generation_canvas_images.py -k 'mysql and (actual_worker_video or image_history_keeps or image_worker_publishes)'，5 通过。此轮早于测试标题键前缀修正。受控传输与内存文件，包含旧模型轮询、多图顺序、视频历史另存。
- 另起独占同版 MySQL 空库，项目根目录用 CANVAS_BROWSER_DATABASE_URL 指向该库、CANVAS_TEST_PYTHON 指向后端虚拟环境 Python，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，node front/tests/publicationBasis.browser.mjs。首轮三次视频通过，追加图片时未启用合成图片模型导致 MODEL_UNAVAILABLE，启用 CANVAS_BROWSER_SCENE_STORYBOARD 后新库六轮通过。画布 af69215f147455e39a04fef4735dc92b 经浏览器请求预检、受理、保存、查看当前与历史，Chrome 重开核对“本次结果仅入历史”。视频在实收后改稿，图片暂停领取后改稿。各三次依次首发、改稿仅入历史、改回并改名发布，六次受控实收正文与预检相符，视频原件逐字节核对，三图每轮下载三份不同内容，位置 0、1、2。文件使用隔离本地存储。已有 Vite CSS 嵌套及动态导入警告。
- 尚未逐项核实移动和无关设计、独立变更素材内容与顺序用途、细分差异说明、跟随关系、选片、撤权与取消过期删卡的迟到竞争。未以此签收全票。
