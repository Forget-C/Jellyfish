# 修后同版隔离重放

本组基于 1ebc9d609b81ea0c3aee885e8498f99b1c7d58d6，backend/app 树 72ef4e14df6049207fe516e19e9e83df529c0558，API 与 Worker 指纹前缀 1ab427a0753f。先在 bacf6d094 跑架构和共享执行 473 通过、退役接口 4 通过，回环监听遭沙箱 PermissionError，未进业务。取得本机监听权限后在上述新头从头重放，不累加旧版数字。本次保留 84d3d6fc1、3d074dc0d、01-comparison 及 79、80 原记录，历史失败及未测范围均不覆盖。

## 复现

从该提交独立检出，无根目录或 backend/.env，在 backend 用 zsh，p 指向具备项目依赖的 Python 3.12。每组新 HOME/TMPDIR，逐例独立合成项目、SQLite 与回环 HTTP，实际 API 和 Worker 或原直调。校准与业务分开，未接真实服务。

```sh
test ! -e .env && test ! -e ../.env || exit 2
p="$PYTHON"
v=tests/agent_validation
runcheck(){
 local h=$(mktemp -d /private/tmp/jf-e4-sv.XXXXXX) || exit
 echo "$h $@"
 env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin HOME="$h" TMPDIR="$h" PYTHONDONTWRITEBYTECODE=1 DATABASE_URL="sqlite+aiosqlite:///$h/contract.db" "$p" -m pytest --noconftest -qs -p no:cacheprovider --tb=short "$@"
 echo result=$?
}
runcheck tests/architecture tests/agent_execution
runcheck $v/test_shooting_policy.py -k batch_retry
runcheck $v/test_storyboard_{wait,choice}.py
runcheck $v/test_shooting_card_baseline.py
runcheck $v/test_shooting_baseline.py $v/test_asset_fallback.py -k appearance
runcheck $v/test_draft_division.py
runcheck $v/test_shooting_factory.py
runcheck $v/test_production_segments.py $v/test_{workbench,direct,chapter}_storyboard.py -k 'legal or later or middle or None or correct or pending'
runcheck $v/test_shooting_baseline.py -k 'not appearance'
runcheck $v/test_shooting_organization_baseline.py -k 'all or custom or queries'
runcheck $v/test_shooting_comparison.py::test_dawn
runcheck tests/directing/test_retired_routes.py -k 'retired_targets or public_contract'
runcheck $v/test_production_segments.py -k 'conflict or looks'
runcheck $v/test_shooting_policy.py -k 'not batch_retry'
for f in $(git diff --name-only --relative 3d074dc0d HEAD -- 'tests/agent_validation/test_*.py' | grep -v '/test_mysql_'); do
 case ${f:t} in
 test_shooting_baseline.py|test_shooting_card_baseline.py|test_shooting_policy.py|test_shooting_factory.py|test_draft_division.py|test_storyboard_wait.py|test_storyboard_choice.py) continue;;
 test_asset_fallback.py) runcheck "$f" -k 'not appearance';;
 test_shooting_organization_baseline.py) runcheck "$f" -k 'not (all or custom or queries)';;
 test_production_segments.py|test_workbench_storyboard.py|test_chapter_storyboard.py|test_direct_storyboard.py) runcheck "$f" -k 'not (legal or later or middle or None or correct or pending or conflict or looks)';;
 *) runcheck "$f";;
 esac
done
```

## 四组与补分析

- 多场累计 2 通过。三场提取首份缺字段，默认 1+1+2，收紧 1+1+1，另加线索和整理各 1，合计 6/5 与回执一致，整理保留 3/2 项。
- 待答与选择 6 通过。章节和工作台沿用原问题待答、切换独立任务、重开与重放，拒绝后不重复提问。见 test_storyboard_wait 和 test_storyboard_choice。
- 原卡 4 通过，含并发和未知。未知组 97a091e0 保留 1 笔预占，输入 2928，输出 65536，未充当实报。以下两例为同条件对照。终态失败卡 06f248b2，feedback_id c0125a11-6cc6-451a-af08-6dca5278b0b9，原分镜 400 后原卡追问，解释 1 笔，记录输入/输出 2928/87，预占清空。依次 17152、2944 B，原句 1、0 次，到卡 3.665 秒，解释重开 0.138 秒。更新 15→18，执行/交互峰值 2521/326→4397/1215 B，Worker/API RSS 249952/378400 KiB。确认卡 8e834363，feedback_id 40449331-53d7-4059-8d0e-d5f9c2f86a3e，依次 17152、6252、6697、10495、3139 B，原句 1、2、1、3、1 次。到卡 3.536 秒，解释重开 0.138 秒，更新 43→46，峰值 5278/1969→5317/2858 B，RSS 254096/379392 KiB。两张卡均沿用原标识重放无新增，换意见冲突。相对 01-comparison 请求字节和更新次数相同，待答时 RSS 不代表终态。
- 一次性文字 6 通过。项目和库分别提取、优化「黑色短发，左眉疤痕。」并读取可编辑结果。左眉有疤的未知回执样本按项目提取、库优化各实收一次，原 Idempotency-Key 返回同任务，换选文 409，保留 dispatch_unknown。
- 拍摄侧 test_draft_division 19 通过。草稿删去分类 [4,11) 后仅补查两句雨景，完整、缺口和工具查阅分别实收 1、2、3 笔，最后一笔含三项分类及 6 次/180 秒累计。查阅匹配 4、8，重开采用无新增。仅余一次停止，越界、残缺、重置、撤权、未知、授权再试、接管及迟到均按各自断言。章节侧 .3-49 原交接保持独立，本组未另验其全部条件。

## 01 同条件测量

与 01-comparison 相同输入、目标、交付与重读方式。JSON 重编码字节，最后一条用户消息中原文或选文出现次数。等待含冷启和轮询，失败时仅为停止等待。更新仅数任务已提交 UPDATE，执行峰值取 execution_progress，以下表内交互为空。RSS 为重读后、进程退出前 Worker/API KiB。单次样本不能证明稳定性能差异。

| 样本、任务 | HTTP/字节 | 全文次数 | 秒 | 写入（次/秒） | 峰值 B | RSS |
|---|---|---|---|---|---|---|
| projects/project b721064a | 200/399 | 1 | 2.096 | 8（3.8） | 1856 | 246336 / 370480 |
| library 25fe15db | 200/399 | 1 | 2.053 | 8（3.9） | 1864 | 245312 / 370368 |
| projects/project/optimize a5a0b92c | 200/378 | 1 | 2.097 | 8（3.8） | 1856 | 245856 / 370416 |
| library/optimize a5122223 | 200/378 | 1 | 2.553 | 8（3.1） | 1864 | 248176 / 371680 |
| draft-gap e8860dcf | 200/4505、200/8440、200/8143 | 1、2、0 | 4.324 | 28（6.5） | 4586 | 253504 / 375568 |
| draft-gap 收紧 1d2bc5ac | 200/4505、200/8440 | 1、2 | 2.164 | 22（10.2） | 3301 | 252720 / 376960 |
| draft 3229f040 | 200/4505、200/8440 | 1、2 | 2.462 | 22（8.9） | 3304 | 254192 / 374640 |
| draft 收紧 5f9721b2 | 200/4505、200/8440 | 1、2 | 2.138 | 22（10.3） | 3303 | 252272 / 375328 |
| bench c66dab39 | 200/5769 | 1 | 2.161 | 14（6.5） | 2828 | 249328 / 374080 |
| bench-gap a51390db | 200/5769、200/5715 | 1、0 | 2.298 | 20（8.7） | 3980 | 249216 / 374272 |
| check e0347196 | 200/4845 | 1 | 3.374 | 14（4.1） | 2558 | 249248 / 375984 |
| actor 9bedc2ef | 200/2762 | 1 | 2.461 | 8（3.3） | 1907 | 253056 / 374160 |
| actor-fallback 3d0734a6 | 400/2762、200/1674 | 1、1 | 2.594 | 10（3.9） | 2776 | 253776 / 373744 |
| draft-unlocatable 830b7cad | 200/4505、200/8440、200/8158 | 1、2、1 | 2.776 | 28（10.1） | 4588 | 253792 / 375760 |

表内 14 组与 01-comparison 的请求数、字节、重复次数和写入次数相同。工作台漏末场基线误报成功，现修正一笔仅发后院，重开两场。画布缺口默认修正一笔，收紧停在两笔，无效摘录整章复查仍失败。演员 400 之后以普通格式重发并计量，外貌四组无工具。店内首存 43b44645 生成和审查分别 17136、6067 B，原句 1、2 次，3.030 秒，29 次更新（9.6 次/秒），执行/交互峰值 3066/236 B，RSS 250928/383504。原先 15 次更新，增加与预占、回执相伴，未逐笔归因。

手写整理两场全场 a791de0e、指定红伞 79806b45，线索 1、整理 3、工具 1、修正 1。依次 3125/9917/7248/8097 B 和 3125/9918/6654/7504 B，蓝帽原句 1/2/1/3 和 1/2/0/2。等待 3.587、3.964 秒，均 20 次更新（5.6、5.0 次/秒），峰值 5451、5185 B，RSS 253936/378800、254176/380032。另组 aacac3e9 重复查场工具执行 2、复用 1、拒绝 3。3194/10091/6662/9432 B，原句 1/2/0/4，复用仍有重发。4.202 秒，21 次更新（5.0 次/秒），峰值 5717 B，RSS 239040/332816。三组交互为空。不能从消息重发推断底层数据库重读次数。

## 79 与 80 覆盖边界

- S08 工厂 2 例及 dawn 3 例通过。收紧一次时仅身份准备实收。合并 f5e72a4c、拆分 883f9604、自适应 b5557405 的专业请求/查阅/修正 2/1/0、6/3/0、2/1/0，重复完整消息 1、5、1，重复答复 0，提交至回执 1324、1496、486 ms。估算输入/输出 18097/677、21072/811、18097/677。相对 01-comparison 估算输入差 +110、−284、+110，现按最终 UTF-8 报文逐笔比对，不将差异解释为费用或证明上下文增减。按授权采用并重开修订 2。仅补 70.4 对应样本，专业进展峰值、RSS 未测。
- 45 原 7 组通过。逐例经管理 test-call 向回环端校准文字、图像、视频，业务窗口仅文字。合法分段 a767f824、设计和补规划 7a6be0cd/37a417f9、中段失败和恢复 8bd70bdc/18d6b04c、交互首存 43b44645、直接生成和重提 46224ba2/8dcb8fa4、章节选择及待处理 5dc358c5 等窗口覆盖确定性预检、应用、重放或拒绝。以各脚本实测窗口为限，自动首存由全程两笔和正式重读证明。
- 同一正向校准另补 conflict 6e697622（6+4 秒与目标不兼容，无正式分镜，保留 10 秒候选、约束和冲突），looks bfdfc666（少年和老年两条独立 Character）。合计再通过 2 例。后者不覆盖同一身份多形象。
- 首批合计 553 通过。其中架构和共享执行 473、退役目标和公开契约 4、上述工厂 dawn 3、本阶段改动的普通 SQLite 测试 73（含补跑策略 11）。策略缺受理上限、归属或依据分别拦截。架构只覆盖已识别的模式，无法证明一切动态路径无旁路。

### 1ebc9d609 扩展回放

再跑 37 组，209 通过、1 跳过。相对 3d074dc0d 新增或修改的 44 个 tests/agent_validation/test_*.py（排除 test_mysql_* 和浏览器）共收集 283 个节点，73+209 通过，test_organization_apply.py::test_split_images 仅隔离 MySQL 执行，在本组跳过。总计 473+4+3+282 = 762 通过、1 跳过。test_card_reconnect 两例和 test_confirmation_explanation 一例日志中的断线与中断错误由 SQLite RAISE(ABORT) 注入，原卡重读和重放断言通过。受控回放集包含无模型或本地契约检查，不能把节点数当作真实外发数。例如 test_division_contract 3、test_division_handoff 15 为 V1 或直接交接边界，实际补查见 test_draft_division 19 例。

扩展部分按文件列出通过数，首批筛过的文件只列补测数量。

- actor_analysis 1
- asset_analysis 7
- asset_fallback 7
- auto_organization 2
- card_expiry 12
- card_reconnect 2
- chapter_storyboard 3
- chapter_wait 6
- confirmation_expansion 3
- confirmation_explanation 3
- confirmation_revision 2
- diagnostic_isolation 3
- direct_storyboard 8
- division_attachments 4
- division_contract 3
- division_gaps 5
- division_handoff 15
- draft_continuity 14
- failure_card_retry 4
- organization_apply 2
- organization_capacity 18
- organization_preview 9
- organization_undo 1
- production_segments 7
- saved_check 2
- shooting_batch 2
- shooting_check 9
- shooting_clues 5
- shooting_model 10
- shooting_notes 3
- shooting_organization_baseline 15
- shooting_retry 3
- shooting_single 4
- submission_race 1
- workbench_division 5
- workbench_objects 2
- workbench_storyboard 7

不据此签收 79 或 80。未独立核准全部 154 条故事、61 个场景及每个继续点的唯一推进者。未知授权、预算、活跃时间、多问题、跨主体跨业务和中断排列未穷举。页面、MySQL 及相邻调用方需独立核对，历史反例原样保留。未测长期内存留存、真实质量和费用，未观测用量仍未知。

## 64b 计量修复后重放

717cfd270256d952840e607fddf452825cbbf9d9，backend/app 树 c1917c243f4d0cb043758985e6e3b6ddba2ab3b1，API/Worker 指纹前缀 26fe4e47c988。切换到该提交后重新按全文开头脚本执行，文件循环自动加入 test_shooting_usage_trace.py，以下只计此版。

首批 553 通过。架构、执行、退役、四组、补查 19 例、正向校准 7+2 组、S08、默认和收紧均在此版实际重放，适用断言与上版一致。下表沿用同一测量口径。

| 样本、任务 | HTTP/字节 | 全文次数 | 秒 | 写入（次/秒） | 峰值 B | RSS |
|---|---|---|---|---|---|---|
| projects/project 415c0ed3 | 200/399 | 1 | 2.057 | 8（3.9） | 1856 | 245936 / 370432 |
| library 68e2ae62 | 200/399 | 1 | 2.731 | 8（2.9） | 1864 | 245216 / 372560 |
| projects/project/optimize fd15564d | 200/378 | 1 | 2.074 | 8（3.9） | 1856 | 246512 / 369504 |
| library/optimize 7edb5118 | 200/378 | 1 | 2.316 | 8（3.5） | 1864 | 248656 / 371392 |
| draft-gap 93b3b23c | 200/4505、200/8440、200/8143 | 1、2、0 | 3.39 | 28（8.3） | 4589 | 255600 / 376336 |
| draft-gap 收紧 597f3bfe | 200/4505、200/8440 | 1、2 | 3.484 | 22（6.3） | 3308 | 255408 / 369312 |
| draft b0b0aecf | 200/4505、200/8440 | 1、2 | 3.869 | 22（5.7） | 3307 | 254320 / 377264 |
| draft 收紧 05beb768 | 200/4505、200/8440 | 1、2 | 3.499 | 22（6.3） | 3307 | 254176 / 377216 |
| bench 040bc470 | 200/5769 | 1 | 4.501 | 14（3.1） | 3054 | 248688 / 375968 |
| bench-gap 2d3d697f | 200/5769、200/5715 | 1、0 | 4.546 | 20（4.4） | 4207 | 250480 / 376048 |
| check 755759c2 | 200/4845 | 1 | 2.222 | 14（6.3） | 2781 | 247440 / 374112 |
| actor 3e93f91e | 200/2762 | 1 | 2.509 | 8（3.2） | 1907 | 251824 / 374576 |
| actor-fallback ffe9dc25 | 400/2762、200/1674 | 1、1 | 2.181 | 10（4.6） | 2776 | 253904 / 375072 |
| draft-unlocatable 34fcbab5 | 200/4505、200/8440、200/8158 | 1、2、1 | 2.613 | 28（10.7） | 4590 | 254272 / 375760 |

- 14 组请求字节、全文次数和 UPDATE 次数与上一版相同。工作台正常、漏末场和检查执行峰值分别增加 226、227、223 B，与本次新增拍摄额度在途记录同时出现。等待含冷启动和轮询，未隔离主机负载。交互首存 1655a751 两笔 17136/6067 B，原句 1/2 次，4.516 秒，29 次更新（6.4 次/秒），峰值 3064/236 B，RSS 252864/384768。
- 终态原卡 d76fe7c1，feedback_id 71319766-ce60-485a-94de-e7feb047b203，到卡 2.151 秒，解释重开 0.087 秒，15→18 次更新，峰值 2520/326→4396/1215 B，RSS 250128/383840。确认卡 b37b5ef3，feedback_id a97d06fa-3d08-4302-adf9-32d7f3138dee，2.333、0.061 秒，43→46 次更新，峰值 5278/1969→5309/2858 B，RSS 252912/385552。请求字节和重发次数均与上版相同。并发与未知回执另测。
- 全场 6e075395、指定 a6da01e9、查场复用 deb6ba12 的请求字节、原句次数、工具、修正与上版相同。4.763/3.501/3.259 秒，20/20/21 次更新（4.2/5.7/6.4 次每秒），峰值 5453/5185/5715 B，RSS 255344/381840、253280/380096、253520/379456。
- 工厂合并 21e1848a、拆分 4baffa3d、自适应 fb6514aa 的请求 2/6/2，查阅 1/3/1，修正 0，重复消息 1/5/1，重复答复 0。估算输入 18097/21072/18097，输出 677/811/677，提交至回执 839/1223/1151 ms。仅补实际校准和结算样本，未知项同上。

新增 test_shooting_usage_trace.py 10 通过（202.46 秒）。每例从原公开任务重读，并将回环请求摘要、次数与原任务逐笔核对。演员备用 5ce2a857 收到 2 笔，库提取 e67dda4d、优化 d2cf7f82、已有资产 502ed7ed 各 1 笔。项目选文 bc765ed2 使用 120 秒默认等待，仅 1 笔，dispatch_unknown，未释放输出预占。工作台 e61231a5 和草稿 dfff06a8 在报告含隐藏输出明细却缺合计时，任务和操作两层保留末笔最大输出，pending_requests 已清零，草稿首笔按 17 结算。33e773a7 明报零按零结算，6a45f1c4 缺整份报告保留估算，b1f00084 首笔后 chapter_budget_exhausted 停止。受控结果不推断真实用量。

本版 52 次 pytest 均返回 0。共 772 通过、1 跳过，和上一版分开计数。架构与共享执行 473，退役契约 4，工厂 dawn 3，本阶段变更的 45 个普通 test_*.py 共 292 通过、1 跳过。其中首批 73，后续 38 组 219 通过（上版 37 组数量逐文件沿用相同结果，新增计量 10）。唯一跳过仍为 test_organization_apply.py::test_split_images，需要独立 MySQL。测试日志中所有 API 和 Worker 报告的修订均为 717cfd270。原卡断线和解释中断三次注入仍按预期出现。本版未覆盖范围与上版一致，不能据此代签完整 79、80。

临时工作树已核对干净并移除。回收各次运行及收集共 116 个临时 HOME、脚本和原始日志。保留本记录和重放步骤，未改生产代码或主工作树。
