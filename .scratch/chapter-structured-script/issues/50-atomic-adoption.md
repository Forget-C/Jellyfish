# 50: 正式依据一致提交

**What to build:** 用隔离 MySQL 在提交中制造冲突，验证剧本、身份、映射和历史共同生效或共同失败。（S07 用户故事 95、103、104、105、109、111）

**Blocked by:** 42

**Status:** ready-for-agent

**验收边界**　使用同一公开路径与隔离 MySQL，按实际时点制造交错。智能操作接实际 Worker 和本地受控提供方。沿 42 的一并保存，用独立会话交错变更引用依据与提交剧本。关联 F682 第 10、11 步。

- [x] 在核对后、正式提交前改变必要原文、身份或解释。旧请求不能误用新依据或只写一部分，保留可读的冲突和本机输入。
- [x] 对照共同保存成功、明确失败、被其他会话抢先采用和仅保存故事层。核实正文、场序、参与者、重要事实、映射和历史始终对应同一套已采用依据。
- [x] 查未改文字而只改参与者或映射的冲突。提交成功后用新会话重读，正式剧本能回到当时原句，历史只增加实际生效的整章变更。
- [x] 涉及引用的资料或文件仍受保护，未获授权的其他章和项目无写入。未提交的编辑不得通过历史或正式读取泄露。

## Comments

- 基线 aeeb4ffcf。F682 第 10、11 步。Chrome、Node 22、实际 Worker、本地受控提供方，两个浏览器场景各自使用独立 MySQL 9.0 空库。设 CANVAS_BROWSER_DATABASE_URL 指向 127.0.0.1 上专属 jellyfish_check_ 库，CANVAS_TEST_PYTHON=$PWD/backend/.venv/bin/python，CANVAS_BROWSER_MYSQL_STARTUP_MS=120000。根目录分别执行 node front/tests/chapterScriptJoint.browser.mjs 和 node front/tests/chapterRecipient.browser.mjs。后者仅在 MySQL 下追加 chapterScriptWrites.mysql.mjs，使用 chapter_write_gate 观察两份写入同时等待章节行锁，结果仅查公开响应。
- 42 两章 677e8256-2118-43dc-b2a2-f139602cf08e、ba875a61-1fda-48b2-bdec-628ad6812da9。主动只存故事层、显式同存和只存剧本成功。草稿任务 002a0b0d4bef4e7484caddc1b0887da3 交付的林渡身份随当前稿一并生效。删去林渡原句或缺确认返回 422，旧剧本和历史不变，两个输入刷新仍可读。
- 交接章 c8ada773-63ee-4b45-b5f0-425bbe2486e3，转换 c2653f607fbb4306b350dbd78f8aaa6a，局部重做 67f96033226348ec8d5276b09f722941。核对后点击联合保存与另一会话只存原文竞争。远端 200，本机 409，显示正式更新并保留本机输入，拒绝的请求无回执。正式重开只见远端新增，完整三场剧本、原判、映射和手改保留。首次测试误比 PATCH 不附带的画布计数，改核正式版本与内容后通过。
- 不改正文，仅改第 2 场参与者称呼，与一并保存剧本和当前版本解释的请求调换先后。两次均先写 200、后写 409。首次仅见院中人且无解释，第二次院内等待者与解释同时生效。新会话核对逐处摘录和原文快照、正式正文、场序、参与者、交接事实、理解和历史，三组各增一条记录（8、9、10），旧记录不变。保存不触发模型。受控主体无对照项目权限时改另一章返回 403，恢复权限后项目、章节和历史均未变。
- 另用空库经 tests.isolated_mysql migrate 升至 b728df05fa28，tests/test_chapter_save_mysql.py 与 tests/services/test_task_mysql.py::test_file_delete_sees_reference_committed_after_earlier_read 共 7 项通过。剧本样本仅引用本章资料，文件保护单独复验已有任务引用阻止删除，未创建拍摄文件。前端类型、lint 基线与 6 项浏览器清单检查通过，无生产契约变动。
