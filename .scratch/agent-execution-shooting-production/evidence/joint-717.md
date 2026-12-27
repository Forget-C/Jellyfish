# S02e.4 联合复跑

717cfd270256d952840e607fddf452825cbbf9d9 独立 detached 树，无本地 .env。前端链接已安装依赖，PATH 依次为 Node 22.21.1、开发 Python 虚拟环境与系统工具。每次测试用 env -i、独立 mktemp -d 作为 HOME 与 TMPDIR，PYTHONDONTWRITEBYTECODE=1。使用合成项目、独立文件目录、真实后端和本地回环提供方。英文任务中心单列，沿用拦截数据。不验证外部模型、计费或未报告用量。

## MySQL 步骤

从 backend 按 [72](72.md) 启动 mysql:8.0.39，容器名改为 jf-e4-joint-717，随机回环端口本次为 34156，直到 TCP select 1 成功。全部使用 utf8mb4_unicode_ci、innodb-flush-log-at-trx-commit=2、sync-binlog=0。容器复用，逐节点新建 jellyfish_check_e4717x 加递增编号的空库，测试后只移除本节点合成库。JELLYFISH_TEST_MYSQL_URL 按 72 指向该库，运行 python -m pytest --noconftest -qs --tb=short tests/agent_validation/test_ 加下列文件、节点及参数。每行对应一次独立调用。

依次为 72（4）、74（10）、73（5）、68（2）、69（8）、70（2）、71（2）。33 个节点首次执行全部通过，无跳过。MySQL 初始化期间 TCP 探测返回 2003，服务就绪后才开始执行。以下 -k 的完整表达式须作为单个参数。

```text
1 mysql_card_race.py -k before  1 passed, 3 deselected in 14.15s
2 mysql_card_race.py -k during  1 passed, 3 deselected in 13.53s
3 mysql_card_race.py -k cancel  1 passed, 3 deselected in 13.00s
4 mysql_card_race.py -k retry  1 passed, 3 deselected in 16.73s
5 mysql_formal.py -k changed and before  1 passed, 9 deselected in 39.86s
6 mysql_formal.py -k changed and after  1 passed, 9 deselected in 26.62s
7 mysql_formal.py -k organization and before  1 passed, 9 deselected in 24.40s
8 mysql_formal.py -k organization and after  1 passed, 9 deselected in 38.23s
9 mysql_formal.py -k repair and before  1 passed, 9 deselected in 30.86s
10 mysql_formal.py -k repair and after  1 passed, 9 deselected in 14.32s
11 mysql_formal.py -k first_save and before  1 passed, 9 deselected in 27.86s
12 mysql_formal.py -k first_save and after  1 passed, 9 deselected in 11.54s
13 mysql_formal.py -k delivery and before  1 passed, 9 deselected in 20.75s
14 mysql_formal.py -k delivery and after  1 passed, 9 deselected in 20.93s
15 mysql_revocation.py -k True  1 passed, 3 deselected in 22.94s
16 mysql_revocation.py -k False  1 passed, 3 deselected in 20.56s
17 mysql_revocation.py -k edit  1 passed, 3 deselected in 19.22s
18 mysql_revocation.py -k deny  1 passed, 3 deselected in 11.50s
19 organization_apply.py -k split  1 passed, 2 deselected in 15.76s
20 submission_race.py::test_generation_race  1 passed in 18.12s
21 shooting_batch.py::test_parallel_extractions_share_one_operation  1 passed in 17.89s
22 mysql_storyboard_last.py::test_last_repair[a-requests]  1 passed in 19.75s
23 mysql_storyboard_last.py::test_last_repair[b-requests]  1 passed in 14.74s
24 mysql_storyboard_last.py::test_last_repair[a-tools]  1 passed in 17.05s
25 mysql_storyboard_last.py::test_last_repair[b-tools]  1 passed in 36.96s
26 mysql_storyboard_last.py::test_last_repair[a-corrections]  1 passed in 48.23s
27 mysql_storyboard_last.py::test_last_repair[b-corrections]  1 passed in 36.80s
28 mysql_storyboard_last.py::test_last_repair[a-review]  1 passed in 30.39s
29 mysql_storyboard_last.py::test_last_repair[b-review]  1 passed in 17.08s
30 mysql_organization_usage.py  1 passed in 20.79s
31 auto_organization.py::test_partial_organization_and_retry  1 passed in 25.84s
32 mysql_organization_takeover.py -k same  1 passed, 1 deselected in 39.02s
33 mysql_organization_takeover.py -k cross  1 passed, 1 deselected in 16.53s
```
## 浏览器步骤

MySQL 结束后检查 18254、18277、4889、18275、18276、28378、29378、28358、29358、28359、29359 无监听。清空环境后额外传入 PLAYWRIGHT_BROWSERS_PATH 指向已安装缓存，PLAYWRIGHT_CHANNEL=chrome，75、76 改用 chromium。依次在 backend 运行 python -m tests.agent_validation.card_browser、python -m tests.agent_validation.workbench_browser，在 front 运行 node tests/taskCenterLocale.browser.mjs。随后按 [75](75.md)、[76](76.md) 和 [78](78.md) 命令顺序运行，78 临时脚本仅将提取旅程切到 SQLite 并替换端口与目录前缀。

- 54 两组通过，待答 4c99ab12，feedback_id 204d9d80-3086-4501-824a-9daa173fbacf。失败 d7634be1，feedback_id 65e6359b-9f67-40e8-84c9-217e720940e1。
- 77 首轮 modify ad2fb4b6 在 storyboardReconnect.mjs:53 重开立即读 inputValue()，预期「为什么需要调整？」实得空字符串，停止该脚本。StoryboardTaskDialogue.tsx:51 在 useEffect 恢复暂存意见，首次渲染与恢复之间可能存在时间差，未确定根因。英文普通任务中心另行执行通过。
- 75 三场 ec34955b、5d0096d2、cb372bb0，中间场预设失败。补提与增量整理完成，7 份回执均累计 7。
- 76 待答 4 次，第二组交付前后均为 13 次，重开与后场失效断言均通过，未见前轮 SQLite 关闭异常。
- 78 三组通过，文字 677fc0e4 / 23a3f25e / 66250316 / cb76cf41，图片 164e1812。优化 adcf97ff / 912016f4 / 5f6de729，取消 153d1665。项目及库过期结果依次为场景 254c9961 / a566460c、道具 5180fb4f / d067806a、服装 d544b200 / 50de6717、演员 6eb787c0 / aa165059。保留既有 CSS 嵌套、动态导入与 util._extend 警告。
- 77 全新临时目录同版本、同环境执行原命令 python -m tests.agent_validation.workbench_browser，四项均通过。修改 c7569c05、feedback_id 94db6ee5-6410-4db1-8b90-57ba8a975684，实收 11。失败 4692ed67、feedback_id 41bfe7ab-35d9-4a7c-81bd-fdcd3859ddfe，关联 12a01bd2 复查通过，实收 6。拒绝 82724bad 保留冲突，实收 7。报告 b8bb8adf / 44271689 / 74fc9afb，实收 5。保留首次失败，未改断言或产品，未证明消除偶发问题。

本轮容器、临时树、依赖链接、合成目录与临时脚本均已清理。上一轮报告独立保留。
