# S02e.7 与 S05a.6 联合审查和复验

用户指定基线 `cb9d9dbcd`。先合入 `26ba71990` 形成 `c48bd5542`，再合入 `770eab62b` 形成 `0b434658b`。均无文本冲突。两轴分别审查基线至第二次合并的差异，以下追加修复及复验，不改写[执行切换原矩阵](89.md)和[人物原矩阵](../../person-asset-integration-acceptance/evidence/46.md)。各组有交集，不能把次数相加作为验收分母。

## Standards

- 违反[任务执行约定](../../../docs/development/architecture/task-execution.md)。两个维护入口直接改任务终态，旧游标只能看到运行中。改由 [TaskService](../../../backend/app/services/task_service.py) 在维护事务追加公开终态，不唤醒后继。由旧事件游标 1 续读到 2，重复核准后仍只有一次失败事件。对应 [test_retired_queue](../../../backend/tests/agent_validation/test_retired_queue.py)。
- [档案照规范](../../../docs/development/architecture/asset-image-management.md)漏记已有演员手工上传的右侧角度。补明适用入口，同时消除抽屉两处单独维护的右侧文案，供对照与入库核对共用。没有扩展生成角度。
- 维护命令调用方式同步至[升级指南](../../../docs/development/guides/database-upgrade.md)，默认值比较行为见[迁移说明](../../../docs/development/architecture/database-migrations.md)。

## Spec

| 依据 | 复核发现 | 修复与证据 |
| --- | --- | --- |
| [U-03、U-04](../spec.md) | 独立旧队列命令只校验编号，同号替换内容仍可落在批准范围 | 与组合退役共用预演、核准、事务和全行摘要。在生成清单后改变同号任务输入，拒绝并保持排队。按原清单重入核对后态及无重复事件 |
| U-03、U-04 | 旧稿任务引用为数组时盘点忽略引用，仍可能建议移除步骤 | 以 verify_task_links 阻断并停止建议移除孤立步骤。[批次用例](../../../backend/tests/agent_validation/test_retired_batch.py)覆盖畸形引用、缺场、全批及重放 |
| H-04 | 字典及数组轮次号令历史配对抛异常，正常续聊受阻 | [历史回归](../../../backend/tests/agent_validation/lab_history.py)先复现两项失败。保留可见历史，最后一次无效或重复轮次后重新积累，任务附件同样核对轮次。历史与压缩组 23 项通过 |
| [人物故事 72、U-05](../../person-asset-integration-acceptance/spec.md) | 定位器直接聚焦、按键和只打印焦点不能证明键盘可达 | [共享导航](../../../front/tests/personLayouts.mjs)从当前焦点按 Tab 或方向键，至目标再按 Enter 或空格，预览和模态框用 Escape。覆盖范围见下，不外推至所有操作与设备 |

## 隔离复验

Python 3.12，显式从被测 backend 设置 PYTHONPATH，使用同一本地虚拟环境。需要无环境文件的用例在临时检出中运行，与主树的开发环境隔离。旧队列及升级只操作本轮一次性 MySQL 9.0 合成库。图片及文字由回环服务响应。

- 初次从主树运行专项组有 12 项失败，含环境文件保护。无环境文件复跑 39 通过，其余两项在查询事件后的同一事务恢复写入时报 MySQL 1192。分开测试事务后，test_retired_queue、test_upgraded_resume 均通过。41 项逐项通过，包含维护重入、批次、预检、等待、媒体、回退、受控分析、接管、开关及额度。另验 test_retired_redo 通过。
- 第 11 票退役入口和两组模型权限复验 74 通过。第 19 票项目分页与未保存原文重放 2 通过。test_remove_only_confirmed_incompatible_drafts 在默认库、混合排序库各通过一次。
- U-01 原始 alembic check 退出 255。库头仍唯一 `c02e06000004`，人物恢复保护匹配。未改表结构和迁移脚本。直接使用回调时计算列触发 AttributeError，改在 MySQL 方言层只处理三组等价写法。最初演练额外中途切换库排序规则，旧外键报 3780，未支持这种改库方式。按第 19 票保持库排序不变，空库、标准和 utf8mb4_unicode_ci 两种 v1.0.0 起点均连续两次升级到头、两次通过检查。把 files.is_project_cover 默认值改为 1 后检查明确失败并指出该列。[回归](../../../backend/tests/test_execution_preflight.py)需 RUN_U04=1。计算列警告仍保留，未逐一重跑全部 19 个历史起点。
- 人物使用 Node 24、Chromium、MySQL 8.0.39、独立文件目录及[既有脚本](../../appearance-candidate-generation/evidence/run.sh)。personCandidateRace、copyRemakeJourney、lookBorrow、appearanceRecast、appearanceAccess、defaultActor、manualPortraitJourney、appearanceAssistance 通过。personRevocation 初次重复确认等待超时，改为先等加载结束并核对提交按钮，重放与键盘重试均拒绝，恢复授权后重读不变。档案照右侧标签因无障碍名称包含位置导致精确匹配失败，改按页签角色与名称匹配，仍核实具体图片。

## J-04 补充对照

沿用[第 82 票](82.md)的 A 起点 `f7c28f86b`。B 为本轮修复后应用。两份独立后端使用同一集成版测试夹具和前端，核对导入目录。仅在临时夹具统计请求。实验室和拍摄按提供方记录的请求 JSON 重新编码计字节，画布按回环端收到的正文计。各行只做横向对比。任务编号、并发顺序和本机负载可变，不以单轮时间推断性能提升。

| 样本 | A 请求数与字节 | B 请求数与字节 | 业务核对 |
| --- | --- | --- | --- |
| test_auto_organization 的三场补提 | 7 / 64822 | 7 / 64821 | 只补失败场，首批与增量整理分开，七回执累计一致 |
| test_shooting_retry 的部分失败 | 6 / 54004 | 6 / 54003 | 未知不重发，未把整理失败当成功 |
| lab_compaction_browser | 13 / 31219 | 13 / 31219 | 新消息使旧摘要失效，重置后的迟报仍记账 |
| lab_reconnect_browser | 1、1、1 / 159、2657、2658 | 1、1、1 / 159、2657、2658 | B 首轮等响应 9 秒超时。反序 B 再 A 复跑原超时设置，两侧均从断线恢复 |
| canvasAssistant.browser 的 REPAIR_ONLY | 26 / 313879 | 26 / 312919 | 用户与助手任务分开，取消和撤权均按原脚本通过。消息条数 110 与 96，不把减少的字节直接认作等质量降耗 |
| lab_mysql_reclaim | 早到路径返回 LAB_DISPATCH_UNKNOWN，未跑完整组 | 3 / 8747 | B 在实际接管与交错下通过，早到按 LAB_REPLY_INCOMPLETE 收尾。两侧结果不等价，不比较开销 |

保留 J-04 和故事 146 部分通过。三种断线用例不同于历史完整及流式各 15 次提交、各四处主动断流的组合。本轮没有该组合的同窗双侧数据，没有为所有路径重采写入频率、内存和时延，也不据此推断真实模型质量、真实费用或实际切换安全性。

## 人物布局与交付限制

- portraitListLayouts 全部 40 组通过，资产库、项目各 40 次关闭后焦点回到查看多角度图片。最初用实际按键记录焦点，提取公共按键函数并添加焦点断言后，1440×900 双主题双语言四组再次通过。没有把第一次运行写成带新断言的全量复跑。
- S05A3_LAYOUTS=cast 的 copyRemakeJourney、S05A3_LAYOUTS=candidateRecovery 的 candidateLookJourney 各 40 组通过。1366 宽以按键进入选角、查看及返回，候选恢复桌面组以 Tab 到达选用按钮，撤权后直接用键盘重试被拒的加入档案请求。文本填入仍用浏览器控件操作，触摸为 Chromium 模拟。未据此宣称全流程纯键盘、物理设备或软键盘覆盖。
- S05a.6 保持 186/190 限定通过。09.4 缺旧模板变量与版本，18.1 同项目同名受唯一性约束，45.5、46.3 缺第 16、18 票首次失败时的完整提供方实收，后续成功无法追溯填补。旧结构整体退出仍受阻，跨租户既有依赖删除保护、细粒度授权及 US80 维持原记录。S02e.7 的 279 项票内工作完成不改变历史专业质量结论。未启动 S06g、S05b、S09b 等后续阶段，未触及实际数据，未调用真实模型和真实媒体服务。

## 集成检查

- 后端常规全量从合并版启动，运行期间并行修复。以 `python -m pytest -p no:cacheprovider -q --tb=short --show-capture=no` 收集 3539 项，3259 通过、279 跳过、1 失败、5 条 Alembic 配置弃用警告。新增默认值专用用例在收集之后加入，独立运行。不可将本轮表述为修复后全量一次通过。
- 唯一失败在 tests/services/test_task_worker.py 第 413 行。0.1 秒总时限内模拟下载还未开始。原设置单模块 17 项复跑通过，其余负载退出后再连续三次各 17 项全部通过。并行负载下的时间敏感性仍需关注，未改超时或删除断言。
- 修复后架构和共享执行规则 502 通过，Pylint app 10/10。前端类型检查、152 个单元测试、Vite 构建通过，Lint 14 项既有、0 新增。保留既有构建分包、浏览器 CSS 嵌套及运行环境警告。布局脚本后续调整经上述浏览器专项复验。Alembic 唯一头与变更前一致。
