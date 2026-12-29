# 独立画布退出后的本人确认

e7bcbc65e，应用与 77c59eb33 树相同。只在无业务 .env 的独立工作树，Node 24.22.1、Playwright Chromium、FFmpeg、空 MySQL 8.0.39 和私有空 MinIO 下复建。脚本 front/tests/fileIndependentExit.mysql.mjs 复用 file_media_access.py 的隔离夹具，33294、39294、51294、41294。生产文件无改动。

首败 t94.WQNkrg 的默认 Worker 未接入测试身份，operator 制样节点失败，未进入删除。改用 tests.support.file_media_worker 注入动态身份和权限后，t94.6fs88J 退出 0。测试准备和退出经公开 API，文件预览、两次本人确认与提交经真实浏览器，结果由公开 API 及私有桶逐键核实。

- 独立画布 eca0c66c。受控制样实收一次 POST /images/generations，任务 5fc2b0b5030d4d10aaedfd788a418147 发布两件。退出前原件 38f68efe 删除 409。退出后无归属、历史 eligible，漏传版本与旧版本各 409。
- 浏览器出现无项目归属及永久删除后果。确认前撤销本人管理员身份，登记 403，浏览器没有发 DELETE。用先前版本直接删除也 403。两键保留。
- 恢复后重新打开详情、本人确认。只发一次 DELETE，无 project_id，confirmed_revision 和 batch_revision 与详情一致。本人原单 f35ec0d3-c3f3-4e11-a870-9b61f1927b7a 显示已受理，另一管理员按号查为空。
- 实际 Worker 后终态 deleted，重放 409，原件下载 410。桶中只减少 generated/5fc2b0b5030d4d10aaedfd788a418147/0，另一件 60da6a94 的 /1 与制样字节相同。文件管理与清理期间提供方实收无新增。定向 ESLint 0 错误、1 条日志警告。

复建命令仅用于本轮临时环境。

```sh
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
export S12A_PYTHON=$PWD/backend/.venv/bin/python
sed 's/-m app.task_worker/-m tests.support.file_media_worker/' /private/tmp/jf12-launch >/private/tmp/jf12-free-launch
bash /private/tmp/jf12-free-launch 94 node front/tests/fileIndependentExit.mysql.mjs
```
