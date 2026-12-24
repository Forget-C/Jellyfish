# 修后隔离 MySQL 复验

集成树 `20577a4603dea604bb8c35e6ca1ca20e80682a98`，首尾无跟踪文件改动。10 组 API、2 组 Chrome 首次均通过。每组全新回环 MySQL 8.0.39 临时容器、临时用户和内存库。合成原文、实际 Worker、本地受控提供方，禁止接业务库。10 组 API 与 Worker 启动版本均与上述提交相同。复跑时每次单设新测试库 JELLYFISH_TEST_MYSQL_URL，在 backend 复用主树虚拟环境运行 `uv run --no-sync pytest -qs tests/agent_validation/节点`。表中为 pytest 秒数。

| 节点 | 结果 | 秒 |
| --- | --- | --- |
| `test_mysql_edits.py::test_competing_decisions` | 通过 | 18.06 |
| `test_mysql_edits.py::test_late_outline[cancel]` | 通过 | 23.70 |
| `test_mysql_edits.py::test_late_outline[deliver]` | 通过 | 13.57 |
| `test_mysql_edits.py::test_late_outline[edit]` | 通过 | 14.16 |
| `test_mysql_outline_search.py::test_search_during_save` | 通过 | 27.07 |
| `test_mysql_review_budget.py::test_review_budget[1-None]` | 通过 | 19.07 |
| `test_mysql_review_budget.py::test_review_budget[2-None]` | 通过 | 18.14 |
| `test_mysql_review_budget.py::test_review_budget[2-known]` | 通过 | 29.82 |
| `test_mysql_review_budget.py::test_review_budget[2-unknown]` | 通过 | 27.73 |
| `test_mysql_review_budget.py::test_review_budget[3-None]` | 通过 | 26.81 |

- 46 同文两次提交等待行锁，超时查回执只见一份新历史，另一方及同号换意图 409。交付与取消同场等待时已交付，取消未登记。实收后先改稿则旧任务成功未采用，先取消则取消终态。四组各实收 4 次，重放不重复生效。
- 47 受控共享操作，扣住回包到另一任务结束。按 1-None、2-None、3-None、2-known、2-unknown 排列，含上游实收 4、5、6、5、5 次。任务分别限 3 次，核对用 1、2、2、2、2，大纲用 0、0、1、0、0，操作余 0。初判在途输出占 65536，复核在途占 65461。工具均 0，除初判组外各一次修正。已知回执只续复核，未知组只结算模拟输入输出 240/75，另一份占用保留，重试 409，未重发。正式章不变。
- 48 保存与历史恢复再保存分别等待锁时，检索仍读提交前版本。超时先核实再重放，同号异意图和新号旧基线各 409。历史 2→3→4→5→6→7，旧摘要切换灯光、屋内、恢复灯光、附属变化保留、必要依据失效关闭。逐页核对及异项目同词隔离通过。实收 4 次。
- 根目录 Node 24.22.1，CANVAS_BROWSER_DATABASE_URL 每组全新，CANVAS_BROWSER_MYSQL_STARTUP_MS=90000，CANVAS_TEST_PYTHON 复用主树解释器。执行 `node front/tests/chapterPartialAdoption.browser.mjs`，章 4c3fe48d，6 项分析。接管禁撤销，新增核对进度、批量逐项往返通过，提交前失权 403 后恢复原意见保存 200，两次旧依据均 409。`node front/tests/chapterOutline.browser.mjs --takeover-only`，章 ced04abc，5 项分析。空线索 422 不切换检索，独立存储区先存 200、本机 409、核对重交 200。延迟 PATCH 发送后接管续写，旧请求 200，新标题重开再存 200。未拦截正式响应。任务计数取公开 POST 201，不推断浏览器全部提供方实收。
- 未验证真实多账号、事务内授权检查后撤权、物理断网、真实语义或费用。Vite 与 Node 既有警告仍在。容器由退出钩子停止自动删除，本轮日志、临时场景和缓存清理。
