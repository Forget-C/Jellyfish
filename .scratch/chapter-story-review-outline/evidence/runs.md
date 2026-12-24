# 同一版本验收记录

本页只记录 `efbbc2b79ea6c5f0e14b9aa65ac5755090a5f0a2` 的运行。基线 `f896864c2`，受控主体为内置 admin，范围按任务和项目授权。开发首验和修正过程按[条件与原票](matrix.md)回查，结论见[第三次检查点](checkpoint-3.md)。不汇总不同任务或不同版本的通过数。常规后端全量在本次专项取证时仍运行，不作为通过依据。

## 后端同版专项回归

专项共 230/230 节点通过，V1 173/173，V2 57/57。四组分别通过 37、36、46、111 项，耗时 380.20、99.68、381.76、114.94 秒，未跳过。常规全量另计。

锁定 `efbbc2b79ea6c5f0e14b9aa65ac5755090a5f0a2`。40 GiB 可用空间下建立独立工作树，不带 .env，不连接实际项目库。独立入口使用合成正文，无模型 V1 直接调用业务契约，受控 V2 以临时 SQLite、本地回环提供方、公开任务及实际 Worker 运行。按 pytest 节点计数，单节点可包含多轮任务，未计入另验的 MySQL。常规 pytest 按仓库规则不收集 agent_validation。

首轮 `test_unique_lookup` 通过，`test_program_search` 在启动提供方时因沙箱禁止绑定回环端口中断，1 过 1 失败，其余未进入。获准在沙箱外对 21 文件全部重跑，代码未变。复跑时在同提交干净工作树 backend 目录设置 `UV_PROJECT_ENVIRONMENT` 为主树 backend/.venv 绝对路径，确保无外部配置。以下分组可依序运行。

```sh
git diff --relative --name-only f896864c2 efbbc2b79 -- tests/agent_validation | grep -v mysql > /private/tmp/s06e51-list
for i in 1 2 3 4; do
  uv run --no-sync python -m pytest --noconftest -vs $(awk -v n=$i '(NR-1)%4+1==n' /private/tmp/s06e51-list)
done
uv run --no-sync python -m pytest -q -rs
uv run --no-sync pylint app
```

V2 节点取 test_auto_lookup（排除 unique_lookup）、test_fact_batches（排除末两项纯契约）、test_later_evidence（仅 later_counterevidence_and_replay 两项），以及 test_handover_outline、test_outline、test_review_delivery、test_review_failures、test_review_progress、test_review_reading、test_semantic_review、test_story_lookup 和 test_story_new_evidence。其余归 V1。受控回执只证明给定行为，正常停止或成功拦截不计为正确交付，真实模型自主性、语义精确率和召回率、费用均未验证。

Pylint 未通过。虽然评分 10.00/10，仍报告 app/schemas/studio/projects.py:256:75 E1101（FieldInfo.value）和 app/services/chapters/tasks.py:442:12 R0916（6/5）。两行均源自 dd71e17b91，已核对该提交为基线 f896864c2 的祖先且两段代码在基线存在。没有更改历史代码。另有沙箱无法写入 pylint 用户缓存的提示。

## 定向核对与大纲的实际用量

同版 `test_review_delivery.py` 合成原文「灯亮。阿旧拥有怀表。」。每次重新走分类与身份，表中从事实任务开始，不计上游。各组事实任务均结束，灯亮保留，除空答组外归属目标达成。随后单独授权的大纲每组实收一次，试图把拥有改为保管，四次均拒绝，章节重读不变。事实重读无新增请求。输出上限和预算估算不能计作真实 Token 或费用。等待为实测秒数，含重启。

| 事实模式 | 实收请求 / 工具 / 修正 | 重复正文字符 | 逐次输出上限 | 估计输入 / 输出 | 等待 | 随后大纲估计输入 / 输出 | 大纲等待 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 一次提交再复核 | 2 / 0 / 1 | 10 | 65536、65075 | 39923 / 789 | 1.101 | 8673 / 284 | 0.935 |
| 分批后复核 | 3 / 1 / 1 | 20 | 65536、65197、64968 | 61411 / 896 | 1.624 | 8657 / 284 | 0.558 |
| 补查实收后答空 | 3 / 1 / 1 | 20 | 65536、65075、64975 | 60515 / 563 | 1.309 | 8425 / 284 | 0.770 |
| 分批后重启续做 | 3 / 1 / 1 | 20 | 65536、65197、64968 | 61411 / 896 | 5.564 | 8673 / 284 | 0.760 |

原稿 F637 用 `test_story_lookup.py::test_diagnosis_and_delivery` 核对。首轮已有全文，三次请求触限，末次工具结果未送至下一判断。实验上限五次可收到修正回执。另用 `test_story_new_evidence.py` 对照分段合成稿，前两次没有尾段，第三次实收 [52,75)，共四次请求后按不同尾段重读拥有或保管。故意缺端时各需五次，三次仍待补。未把程序附材、受控选择或扩大实验上限记作自主达标。历史四次、五次与八断点结果按[第二检查点](checkpoint-2.md)单列。

## 隔离 MySQL

本轮在独立工作树逐场景启动 MySQL 8.0.39。每次使用临时容器、内存数据目录、新库新用户、回环随机端口，结束停止并自动删除。用真实 API、Worker 和本地受控提供方。复跑时每个参数分别在全新测试库设置 `JELLYFISH_TEST_MYSQL_URL`，从 backend 执行 `uv run --no-sync pytest -qs tests/agent_validation/文件名::用例名`。Chrome 从根目录按浏览器复跑环境另设 `CANVAS_BROWSER_DATABASE_URL` 指向全新测试库和 `CANVAS_BROWSER_MYSQL_STARTUP_MS=90000`。禁止连接业务库。API 和 Worker 启动记录版本均为 `efbbc2b79`。数据库锁仅安排顺序，结果按公开回执、重读和提供方实收判定。

### 46 并发与权限

`test_mysql_edits.py` 四组分别通过，每组含上游共实收 4 次。首个并发提交的终端输出截断，单独空库复跑取证，不重复计数。

| 用例 | 实际时序及结果 |
| --- | --- |
| test_competing_decisions | 同一原稿，两份人工意见和概述均等待章节锁，前者客户端超时。放锁后另一方 409，按原号找回「灯光乍现」和暂缓意见，只增一条历史。重放回执相同，同号不同意图 409 |
| test_late_outline[deliver] | 交付等待章节锁，取消等待任务锁。放行后交付已采用，取消读回成功终态但未登记取消。历史不增 |
| test_late_outline[edit] | 提供方已收未答时先保存灯灭。旧任务成功但未采用，只增改稿历史 |
| test_late_outline[cancel] | 已收未答时登记取消，放行后取消终态，章节与历史不变。三组原号均找回原任务，换范围 409 |

另两次独立 Chrome 通过。`chapterPartialAdoption.browser.mjs` 接管后旧窗不能撤销或保存。批量提交前撤销受控更新权，403 后保留两项输入，恢复权限后同内容可保存，旧依据两次均 409。`chapterOutline.browser.mjs --takeover-only` 独立存储区先保存 200，另一方 409，对照后保留重交 200。另一次仅延后发出 PATCH，接管、续写标题再放行，旧请求 200，新窗重开保存 200。未截获或替换正式响应。未覆盖真实账号、授权检查后事务中撤权、物理断网及新建同名稿迟到成功。

### 47 额度、接管与重放

`test_mysql_review_budget.py::test_review_budget` 每个任务请求上限 3，两个草稿在开发验证入口绑定同一合成操作。扣住核对回包至大纲有终态，核实另一方仍有预留且双方重放均找回原任务。共用额度不代表普通产品默认合并操作。下表用量均为请求，双方工具均 0，除上限 1 外核对各记 1 次修正。实收含上游 3 次。

| 参数 | 核对用 / 余 | 大纲用 / 余 | 操作用 / 余 | 实收 | 终态及重读 |
| --- | --- | --- | --- | --- | --- |
| 1-None | 1 / 2 | 0 / 3 | 1 / 0 | 4 | 初判在途，核对结束未达标，大纲触限失败 |
| 2-None | 2 / 1 | 0 / 3 | 2 / 0 | 5 | 复核在途，大纲失败，核对目标达成 |
| 3-None | 2 / 1 | 1 / 2 | 3 / 0 | 6 | 大纲收到正式事件，双方仅交草稿 |
| 2-known | 2 / 1 | 0 / 3 | 2 / 0 | 5 | 已有初判回执后中断，只续复核，大纲失败 |
| 2-unknown | 2 / 1 | 0 / 3 | 2 / 0 | 5 | 复核外发未回时停机，接管后核对失败，重试 409，没有重发 |

大纲终态时，初判在途占用输出 65536，复核在途为 65461。每轮已结算模拟输入 240、输出 75，未知组只结算一次，另一份输入输出占用保留。各组正式章节重读不变。

### 48 可见性

`test_mysql_outline_search.py::test_search_during_save` 在第二次正式保存和恢复再保存分别等待行锁时查列表、历史、标题及关键词。起始 2 条历史，自动结果未发布，旧摘要命中。首次保存后 3 条，「灯光乍现」生效。第二次等待时仍查到前者，超时后核实回执变为「屋内明亮」，共 4 条。重放不增档，换意图或持旧基线提交均 409。恢复草稿及等待时仍用第二份，恢复保存后换回第一份，5 条。删除门开只使附属线索待查，6 条。灯灭使概述失效，7 条，标题仍可查，旧摘要与两份概述均不再命中。按每页一条核对同项目二、三页切换及异项目同词隔离。含上游实收 4 次。

## 前端与真实浏览器复验

集成工作树 /private/tmp/jellyfish-s06e，提交 efbbc2b79ea6c5f0e14b9aa65ac5755090a5f0a2，启动时无跟踪文件差异。磁盘余量约 40 GiB。只用合成章，受控提供方不评价真实模型的自主发现能力。脚本分别启动 Vite、无头 Chrome、独立 SQLite、隔离后端与实际 Worker。browser-runtime.mjs 把 cwd 和 PYTHONPATH 设为本工作树 backend，复用主树解释器。

### 浏览器复跑

在集成根目录执行。需允许监听回环端口及启动 Chrome。

```sh
pnpm --dir front run typecheck
export PATH="$HOME/.nvm/versions/node/v24.22.1/bin:$PATH"
pnpm --dir front run test:unit
export CANVAS_TEST_PYTHON=/Users/extreme/Projects/github.com/jellyfish/backend/.venv/bin/python
unset JELLYFISH_BROWSER_OUTPUT
# 按下表分别代入脚本名和可选参数，每次使用全新临时目录
TMPDIR="$(mktemp -d /private/tmp/s06e-browser.XXXXXXXX)" node front/tests/chapterFactLayouts.browser.mjs
TMPDIR="$(mktemp -d /private/tmp/s06e-browser.XXXXXXXX)" node front/tests/chapterOutlineUpdate.browser.mjs --layouts
```

- Node 25.9.0 下 npm 与规定的 pnpm 类型检查均通过。沙箱首次 npm run test:unit 有 37 项失败，包含本地端口 EPERM 和 Chrome 启动权限错误。获准在沙箱外用 Node 24.22.1 运行 pnpm 测试，149 个测试点全部通过。
- 首次 FactLayouts 在监听 28663 时 EPERM，未进入页面。下表记录开放本地回环权限后的结果。保留 Vite CSS、动态导入、浏览器数据与 Node 弃用警告。
- 未跑 chapterOwnership 的拦截回执路径，亦未使用 chapterStopAnalysis --lost。chapterOutline --takeover-only 仅延后发出 PATCH，实际服务响应正常返回。独立脚本不合并为单章全流程。

### 同版脚本

|脚本与参数|退出码|建章 201|分析任务 201|创意任务 201|
|---|---|---|---|---|
|chapterOwnerGap.browser.mjs|0|1|4|0|
|chapterOutlineUpdate.browser.mjs --layouts|0|1|5|0|
|chapterOutline.browser.mjs --takeover-only|0|1|5|0|
|chapterOutlineUpdate.browser.mjs --during=discard|0|1|5|0|
|chapterParticipants.browser.mjs|1|1|5|0|
|chapterStoryFacts.browser.mjs|0|4|27|1|
|chapterOutlineUpdate.browser.mjs --during=outline|0|1|5|0|
|chapterDeliveries.browser.mjs|0|1|6|0|
|chapterParticipants.browser.mjs|1|0|0|0|
|chapterOutlineUpdate.browser.mjs|0|1|5|0|
|chapterOutlineUpdate.browser.mjs --during=raw|0|1|5|0|
|chapterOccurrences.browser.mjs|0|1|5|0|
|chapterReviewNavigation.browser.mjs|0|1|2|0|
|chapterOutlineUpdate.browser.mjs --during=reason|0|1|5|0|
|chapterOutlineViews.browser.mjs|1|1|5|0|
|chapterReview.browser.mjs|0|3|2|0|
|chapterFactCitations.browser.mjs|0|0|5|0|
|chapterOutlineFidelity.browser.mjs|1|1|5|0|
|chapterFactLayouts.browser.mjs|0|1|43|0|
|chapterFactUses.browser.mjs|0|1|5|0|
|chapterOutlineDraft.browser.mjs|0|0|8|1|
|chapterBatchGaps.browser.mjs|0|0|5|0|
|chapterBatchReferences.browser.mjs|1|1|0|0|
|chapterFactEntries.browser.mjs|0|3|18|1|
|chapterStorage.browser.mjs|0|3|0|0|
|chapterOutline.browser.mjs|0|4|17|0|
|chapterFactReferences.browser.mjs|0|1|6|0|
|chapterParticipants.browser.mjs|0|1|5|0|
|chapterBatchReferences.browser.mjs|0|1|0|0|
|chapterClassificationReview.browser.mjs|0|1|0|0|
|chapterHistory.browser.mjs|0|1|0|0|
|chapterStopAnalysis.browser.mjs|0|1|1|0|
|chapterLegacySummary.browser.mjs|0|11|0|0|
|chapterPartialAdoption.browser.mjs|0|1|6|0|

201 按独立后端 HTTP 日志中的公开 POST 路径逐项计数，只代表收到成功创建响应。任务数与模型实收分别列出，未统计的实收保持未知。

### 40 组逐格结果

每行前三项为视口、主题和语言。事实栏记录通过后的任务 ID，包含空态、处理中、受阻提示、比较、返回、暂缓、焦点与未交意见。预览和列表另走独立章。纯色以键盘 Enter 操作，渐变以模拟触控操作，事实入口含点按，文字以 fill 输入。跨宽度保留自定义输入，列表验证搜索、末行和编辑可达性，最后一组进入编辑。原文预览仅宽度至少 1024 检查。未逐格保存，未逐格交替两种输入，未用真机。

|视口|主题|语言|事实|长概述预览|正式列表|
|---|---|---|---|---|---|
|1920x1080|solid|zh-CN|bfd755add35344abae3c7aeaf680920a|通过|通过|
|1920x1080|solid|en-US|158a461689c5473cb955ddcbb5ff487f|通过|通过|
|1920x1080|mist|zh-CN|852cc90568bb4f9382245d0da192bc88|通过|通过|
|1920x1080|mist|en-US|f33a61f9c00c43e5897ccb6012cb1244|通过|通过|
|1440x900|solid|zh-CN|0a22626b6a574d16aafed36042fd3a00|通过|通过|
|1440x900|solid|en-US|e1b87da7c1354622ab34c2ea09654131|通过|通过|
|1440x900|mist|zh-CN|51d6fcf2809a478f8fea201096106ddd|通过|通过|
|1440x900|mist|en-US|fbb8bdbbe436444fbcb5d5e0f84a4ad4|通过|通过|
|1366x768|solid|zh-CN|95d58b7e769b4e09aa7bdc215779b246|通过|通过|
|1366x768|solid|en-US|57a93dac7a0c4483af52116e60638903|通过|通过|
|1366x768|mist|zh-CN|147988e34b47450680a810ba349cc5db|通过|通过|
|1366x768|mist|en-US|91a6dc7ad52b4569a3908b4533251b4b|通过|通过|
|1024x768|solid|zh-CN|bdddbcc334ca494fbb6f5a26568d9032|通过|通过|
|1024x768|solid|en-US|3feafb81e5cd4b09aa01ee6932457425|通过|通过|
|1024x768|mist|zh-CN|4e279f2bc2f84dbd9fc41c9a063a5b30|通过|通过|
|1024x768|mist|en-US|6d92f56e83ac44639e15cf99f6b348f9|通过|通过|
|1024x440|solid|zh-CN|b26d2e0749db494390dafc41630f0980|通过|通过|
|1024x440|solid|en-US|d5de101813784868ad7143292cd16e13|通过|通过|
|1024x440|mist|zh-CN|d4f4f607b8af49db8355fbf1efbb82d2|通过|通过|
|1024x440|mist|en-US|622922a14be842cda3c94111be64ae68|通过|通过|
|390x844|solid|zh-CN|8c3f7b604b3c4187ac81e51f7fb47544|通过|通过|
|390x844|solid|en-US|229e932bdc454ea5b992634bb8acfaf5|通过|通过|
|390x844|mist|zh-CN|4b5afe357856496fb5e7658961e7321a|通过|通过|
|390x844|mist|en-US|15ffc96bf2d44427b4e93a8092e5fa38|通过|通过|
|375x768|solid|zh-CN|91d2c742621048f59d186dd6a3c90bc9|通过|通过|
|375x768|solid|en-US|9edab16528cb46b190c640a1d3b49c47|通过|通过|
|375x768|mist|zh-CN|0f2d3bcb514d4e0d90f9528e3cbf12d9|通过|通过|
|375x768|mist|en-US|6d3a120c01394f72968592dbba781eeb|通过|通过|
|767x800|solid|zh-CN|14d7ac1283b14ef18102e7d67a7cc681|通过|通过|
|767x800|solid|en-US|4b48b22fdfcb4604a215309b074d3538|通过|通过|
|767x800|mist|zh-CN|a75e5aa1be5b4457b01f74d705195a47|通过|通过|
|767x800|mist|en-US|10b60eb87ee14942bbe2719673ac18a2|通过|通过|
|768x800|solid|zh-CN|c99d7dbe8f774990af3f2d0836abeef6|通过|通过|
|768x800|solid|en-US|e445a675fa80463b8db2b2c1daad1f87|通过|通过|
|768x800|mist|zh-CN|a5e77601f27e403aa7deeeeb3be3a069|通过|通过|
|768x800|mist|en-US|a2905b07847e4647b7a25fc3343d565a|通过|通过|
|683x384|solid|zh-CN|ae0e5226fbca441497bb14cf64005bc7|通过|通过|
|683x384|solid|en-US|be3c831bafae4068a1cc60fda412d502|通过|通过|
|683x384|mist|zh-CN|89b16c541cbb4f64825c5fbe14923c48|通过|通过|
|683x384|mist|en-US|51f434a53c934a358c10450e2475fba8|通过|通过|

### 三入口与证据边界

FactEntries 原始输出依次列出入口、章 ID、当章分析任务数、累计分析实收、累计创意实收。

```
创意取用 e8b57082-0572-41a5-ba6f-7e03ad683e9c 6 7 1
直接输入 6f748ee2-6ca0-40b6-9648-a579ea601f57 6 14 1
编辑已有 27263329-a22d-4cb8-8b0f-d96cf3a42912 6 21 1
```

- StoryFacts 三入口各 9 项分析，共实收 27 次分析请求，另建 1 项创意任务。4 章含模型能力不足时只创建标题的对照。首次建议按原输入实收，后续其他范围空白。与 FactEntries 分库，不能相加推导同章交接。
- OutlineUpdate 默认仅附属项变化，另测保存失效、三方差异、预览、应用与检索。布局模式下检验长文与跨宽度。discard 分支只到返回前放弃本机输入，不能推出返回后所有交错均安全。
- Participants 首次在保存重开后从青年改选「林渡 · 老年」时等待下拉项 5 秒超时。第二次新库复验在项目页加载 15 秒超时。

### 回归问题与修复建议

efbbc2b79 下 chapterOutlineViews.browser.mjs 第 148 行，早晨误认、随后收起眼镜样本，首次大纲符合预期。第二次故意遗漏认知限定，任务确实失败，预期错误包含「认知」，实际只有「请核对概述与所引事实」，后续样本未进入。chapterOutlineFidelity.browser.mjs 第 87 行预期「共同条件」，同样收到该通用提示。
backend/app/services/directing/errors.py 第 6 行 DirectingOutputError 继承 ValueError。31d3b88e3 在 backend/app/services/chapters/outline.py 第 309 行引入的异常捕获将领域错误和解析错误一并覆盖。建议先透传 DirectingOutputError，再处理普通 ValueError、IndexError，补认知、共同条件、缺口原句及无效结构的回归断言。原有脚本断言保持不变。

- Participants 第三次新库原脚本通过。BatchReferences 首次在双窗接管后第 66 行等待「待核对」按钮 12 秒超时。临时诊断副本仅额外记录两个页面状态，完整运行成功，未计入结果。低并行下未改动原脚本以新库重跑亦通过。两者存在时序波动，尚不能断定根因。
- FactEntries 每章分类、身份、指代、事实、首次大纲和更新各一项，另有一次物主专项复核。三章均完成。3×6 项分析任务加 3 次复核，分析实收 21 次，另有 1 次创意。脚本观察范围内定位、切换权限、预览、保存、检索、重开未增加实收。核对撤回、人工纠正和主体切换，手改两处，删去设备重启句后仅概述和推进 2 进入更新要求，手改行动保留，应用到编辑稿未提前命中新词，保存重开后「眼镜转递」命中且「设备初停」不再命中。未证明三个版本同时显示。
- Outline 默认四个分支「有意留白」「关键缺失」「次要」「中断」全部通过，另单独跑接管分支。未将错误回执、未验语义样本或其他专项的结果折成全章通过。

### 结论

同版 31 个不同浏览器脚本与参数组合，按每组合最后一次未改动脚本的结果计 29 通过、2 失败。共执行 34 次（另有沙箱被阻及 1 次临时诊断，不计入分母）。上表保留时序超时与复验行。40 组事实、40 组概述对照及 40 组列表均经逐项日志确认通过。

PartialAdoption 完成取消与重试、隐藏关联、局部暂缓、403 后重读不变、保存后历史和重开。FactReferences 改一处指代并保留独立事件。ClassificationReview 同账号双窗口、History 历史恢复、StopAnalysis 续写与取消、LegacySummary 旧摘要检索分别通过。没有证实原文、事件、关系和概述四处均能回到同一疑问，也没有证实无模型下全部普通操作及每个交错的提供方实收。不得将不同章和不同专项结果推成该两项通过。第 49 票第 2、4 项保留缺证。第 50 票限脚本范围，不含 T14、T17、T18 全部语义样本。

### 失败日志摘录

Participants-first

```
locator.click: Timeout 5000ms exceeded.
Call log:
  - waiting for locator('.ant-select-item-option-content').filter({ hasText: '林渡 · 老年' })

    at choose (/private/tmp/jellyfish-s06e/front/tests/chapterParticipants.browser.mjs:177:86)
    at async file:///private/tmp/jellyfish-s06e/front/tests/chapterParticipants.browser.mjs:181:3 {
  log: [
    "  - waiting for locator('.ant-select-item-option-content').filter({ hasText: '林渡 · 老年' })"
  ],
  name: 'TimeoutError'
}

Node.js v24.22.1
```

Participants-second

```
page.goto: Timeout 15000ms exceeded.
Call log:
  - navigating to "http://127.0.0.1:15312/projects/canvas-project?tab=chapters", waiting until "load"

    at /private/tmp/jellyfish-s06e/front/tests/chapterParticipants.browser.mjs:75:14 {
  log: [
    '  - navigating to "http://127.0.0.1:15312/projects/canvas-project?tab=chapters", waiting until "load"'
  ],
  name: 'TimeoutError'
}

Node.js v24.22.1
```

BatchReferences-first

```
locator.click: Timeout 12000ms exceeded.
Call log:
  - waiting for getByRole('button', { name: '待核对', exact: true })

    at /private/tmp/jellyfish-s06e/front/tests/chapterBatchReferences.browser.mjs:66:23 {
  log: [
    "  - waiting for getByRole('button', { name: '待核对', exact: true })"
  ],
  name: 'TimeoutError'
}

Node.js v24.22.1
```

OutlineViews

```
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /认知/. Input:

'请核对概述与所引事实'

    at check (file:///private/tmp/jellyfish-s06e/front/tests/chapterOutlineViews.browser.mjs:148:14)
    at async file:///private/tmp/jellyfish-s06e/front/tests/chapterOutlineViews.browser.mjs:13:1 {
  generatedMessage: true,
  code: 'ERR_ASSERTION',
  actual: '请核对概述与所引事实',
  expected: /认知/,
  operator: 'match',
  diff: 'simple'
}

Node.js v24.22.1
```

OutlineFidelity

```
AssertionError [ERR_ASSERTION]: The input did not match the regular expression /共同条件/. Input:

'请核对概述与所引事实'

    at file:///private/tmp/jellyfish-s06e/front/tests/chapterOutlineFidelity.browser.mjs:87:10 {
  generatedMessage: true,
  code: 'ERR_ASSERTION',
  actual: '请核对概述与所引事实',
  expected: /共同条件/,
  operator: 'match',
  diff: 'simple'
}

Node.js v24.22.1
```

本轮浏览器子进程全部结束，35 个临时场景目录、隔离数据库、Vite 缓存、诊断脚本及中间日志均已清理。仅保留本报告。
