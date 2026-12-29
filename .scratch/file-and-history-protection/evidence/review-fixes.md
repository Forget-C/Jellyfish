# 文件保护审查修复与复建

本记录追加在原票和验收表之后，保留各轮首败与未签项。审查范围为 6dc1c95e2 至 5eb579a2c。修复树 jf12-fix 从 5eb579a2c 建立。独立 Standards、Spec 审查的 3 项规范问题、6 项实现问题和 3 项验收缺口分开记录。

## 验收边界

沿用原票。浏览器确认选择、焦点、失权、回执和重开，公开 API 核对资格及原单，独占 MySQL 8.0.39、MinIO 私有空桶和实际 Worker 核对恢复和对象存续。本机合成提供方只在制样用。HTTP SQLite 夹具和存储边界故障测试单列，不代签真实并发。没有接入业务环境、真实模型或媒体服务。

## 实现与证据

1. 本人申请（36、57、66）。单件和批量共用本人清单及锁内版本。旧版带版本的重放返回 409，无版本空操作保持 200 并明确 meta.accepted 为 false。旧版无批号不能查为本人受理。HTTP 首败是空操作 meta 为空。t93.IvFePs 使用 Node 18 被 Playwright 拒绝，切换 Node 24 后 t93.qljvyK 首败单件缺 batch_id。t93.cp6aCc 在三窗口使用两位管理员。b6600a04 原单断响应，双击仅发一次，查回本人已受理，他人读取为空。他单未送达保持待核实，另一单迟到响应及清理后的重放均 409，重读他单拒绝。实际 Worker 后同名同字节 8ac6795d 保留，提供方实收 0。t95.ijESbh 的 f137a4f3 在多项目变更后拒绝旧版本，重新确认后受理，清理前后重放均 409。5b7c2242 在项目中受理。中英文、两主题、桌面与窄屏通过，生成实收 0。
2. 本地暂存（55、57、60）。HTTP 首败跳过接口 404。逐件提交前仍按同源浏览器的实时暂存判断，阻断只向本人原清单登记拒绝，不能覆盖结果或触发删除。登记跳过的响应不明时查回原批号。t94.i01YR8 的 df5e2779 本人原单，9af45ec2 有未保存画布封面，另一件成功，一件主动排除。立即和重开仅两项且分别未受理、已受理。放弃另一处暂存后仍须本人再确认。受控生成实收 0。
3. 历史资格（43～47、53）。真实后端应用夹具生成两轮，补建第二轮曾将旧输出作为参考的任务与节点关联。首败 eligible 但 can_request_deletion 为 false。现将普通参考与已验节点对照，送验和派生仍分别核实，普通上传有额外影响同样要求纳入，未核清则保留并提示。HTTP 验证无版本 409、正确版本 200。真实配对画布 s12b44.RepsclQg 先选片 200 导致删除 409，先申请删除 200 导致选片 422。只减少 generated/015949c5a08048d4b6a8587652fd8d2e/0，重放 409，704d9f33 和选片 1c024534 保留。s12b45.lm2OPICB 释放旧输入 c7bfcb1c，保护另一件 a661b8dc，重开重新制作用新任务。普通参考与旧输出组合尚未在真实浏览器独立制样。
4. 目录隐藏报告（39～43、50～51）。原夹具无效自由画布使恢复后仍未知，换成范围外独立项目报告，详情未知而目录仍命中 clip。改为在分页与全选之前批量核对报告送验字段和逐件画布范围。项目、全局 HTTP 目录及全选的前后对照通过。此为 SQLite 合成报告边界。
5. 领取时共享键（32～35、59）。前件删除期间给仍保留的旧件补入下一件的键作预览，首败误发 files/b 的存储删除。锁内按原件、预览键重查全部有效持有人，复验仅发 files/a。现有上传、复制与生成使用独立文件或任务身份生成键，Take 预览使用文件锁和文件 ID 专属键。公开入口未见任意指定同键的写入能力。没有对绕开应用、在领取后直接写库的外部导入作互斥保证。
6. 同前缀邻件（33～35）。首败两件邻件令 files/a 清理未完成。修复后先遇测试夹具不接受后续页的 KeyError，补全分页后清理组 13 通过。t96.Gtovle 对 62e68ffd 原键补 .a、.b，7 件清理完成，两邻件、共享对象及其他租户数据保留。最后一位持有人退出后才清理共享对象，提供方实收 0。

s12b47.Ca4sSlB4 的 770db15e、8ed9c92a 两件逐件核实额外影响后受理，实际清理各一个生成键，重放 409，报告、历史、其他材料和管理期间调用计数对照通过。

## 规范与交互

- 登记失败与丢响应。在 t94.i01YR8 先阻断登记，后取到登记成功再断响应。两次都保留固定名单、勾选和排除，未发 DELETE。按原批号核实分别暂无申请、已登记。重新读取原名单并核对版本，变更项须重新选择，再次本人确认才建新单。旧单未送达项保留待核实。
- 多项确认。t94.WcRerP 首败非法 review 未阻断，入口对空值、非法字符和超过 64 字符的标识整单阻断。t94.sVZpUr 首败默认有三张明细。t94.i01YR8 默认总览无明细，键盘进入逐件卡并聚焦，下一项显示 2 / 3，返回入口恢复焦点，再展开明细排除一件。t94.SX0N5D 追加 375×768 摘要实测为 3 行，紧凑界面改为实际纳入与总数、预计释放与未知数，分组数随明细保留。b45b6a0a3 的 t94.TaGglw 复验两行通过，ce0b35c6 原单保护 aa36ab83，登记失败、断响应、原单重开和焦点对照通过。
- 同步两份展示规范。筛选、退出批量清空，刷新和排序保留原件身份。真实目录每轮 24，演示数据才扫描 96。
- 集成全量另报。回归树 MySQL 全新初始化首败 files.delete_storage_failed 反射为带引号的 0，声明值 false。仅对该表该列该组值认可等价。dc95b0430 引号转义有误，14a5b6dbb 更正，回归树空库两轮及 aa1101000001 升级三次 schema 一致。

## 复建与交接

在无业务 .env 的本树使用独立依赖、Node 24.22.1、Playwright Chromium、FFmpeg 和隔离回环端口。以下本轮临时启动脚本复用 backend/tests/support/file_media_access.py 的初始化流程，端口尾号 NN 对应 332NN 空库、392NN 私有桶、512NN 应用与 412NN 前端。93 和 96 分别待 start Worker 与 pending, verify storage 后启动 Worker，94 和 95 预启动 Worker。所有实际释放均只在这些一次性环境或下述场次隔离环境内。

```sh
export S12A_PYTHON="$PWD/backend/.venv/bin/python"
bash /private/tmp/jf36-run 93
bash /private/tmp/jf12-launch 94 node front/tests/fileLocalDraft.mysql.mjs
bash /private/tmp/jf12-launch 95 node front/tests/fileDeletion.mysql.mjs
bash /private/tmp/jf12-fix32-run 96
bash /private/tmp/jf12-fix44-run
bash /private/tmp/jf12-fix45-run
bash /private/tmp/jf12-fix47-run
pnpm --dir front run typecheck
cd backend
.venv/bin/python -m pytest -q tests/test_files_catalog_api.py tests/test_file_deletion_api.py tests/services/test_file_cleanup.py tests/test_generation_canvas_images.py tests/services/studio/test_files_delete.py tests/test_tenant_queries.py
UV_NO_SYNC=1 uv run pylint app
```

场次复建环境、独立端口与入口分别沿 44、45、47 的 Comments，换用当前工作树解释器。后端定向 63 通过、3 跳过，Pylint 10.00，沙箱不允许写默认统计缓存。前端 typecheck 通过，定向 ESLint 无错误，测试输出日志 29 条警告。既有 CSS、动态导入和 Node 弃用提示保留。

S01b 18 用请求、入口、批号和文件身份核对登记、跳过、受理及完成。S02g.2 20 切表后同版复跑目录、历史混合输入、报告、删除竞争及恢复。新增 CanvasRunNode.task_id 对应与 TaskInput、Task.kind 范围核对，沿用 TaskQueries 的状态判断。目录批量读取送验字段，Worker 按键复查持有人。OpenAPI 与生成客户端新增 skip_file_batch_item，补充旧版删除空操作语义。无新用途登记、数据库迁移、通用任务字段、领取或终态修改，业务不读 Trace。

## 仍未签收

- 23、49 的单独动态样本。processing_sources 只从内容卡或已发布视频取来源，published_videos 必须关联当前输出。这两者本身已提供保护。不能以改库移除来源制造可提交的动态单因样本。
- 58、68、69。已对齐 S11 的空值和非法标识拦截、默认不选。6e7b8a2ee 的联验为历史证据。修复后跨线结果由独立联验记录，制作授权并存与各分窗计量仅按实测签。
- 65、69 的同版矩阵、任务切表与最终分母由集成记录汇总，不从本次定向复验推算。原票首败和缺证仍保留。

## 335faf24e 英文复审

首次全量前端单测的英文词条覆盖检查报告 15 处调用缺少 13 个不同译文。补齐原单状态和统计、翻页与核对反馈。375×768 下把未知数移到纳入数量同行，释放估算单列。沿上文 94 重建，t94.Fx8BkW 因只设置浏览器 locale 而没有设置应用语言，等待英文入口超时。t94.OJZ3Ht 明确选择 en-US 后通过。英文空单、阻断读取后的错误、历史原单无中文混排、刷新统计入口与两行摘要均通过。仅在显示测试中用浏览器替换一份合成原件的大小为 9007199254740991，未上传或申请删除超大文件。中文逐项及断线、重开和实际 Worker 复验通过，提供方实收 0。Node 24.22.1 运行 pnpm --dir front run test:unit 初次受沙箱回环及 Chromium 权限限制，独立本机环境最终 157/157。typecheck 通过，定向 ESLint 0 错误、2 条测试日志警告。无后端或契约改动。

## 533d55a6b 后端全量复验的两个 409

- 多项目旧测试在首单受理后再次用相同版本要求 200。按已修订的受理契约检查第一次 200，项目已解除且 pending，重放 409，重读整个详情与重放前一致。
- 独立画布删除会解除运行登记。原始测试无版本请求得到 409，追加详情检查首败为 history、零使用、无归属但 retain 且无版本。现仅在完整核实无其他用途、无登记、无额外影响后，核对本人非旧版无项目画布节点任务、单一历史输出、发布状态、输出序号和原件存储键。节点缺失本身不赋予删除资格。该路径不区分节点消失的具体原因，判断依据为独立核实的已发布历史原件。来源键错配时详情无资格，持此前版本仍 409。
- 无项目也按锁内详情核对 confirmed_revision。FileDeletion.tsx 第 31～36 行不依赖项目传递批号、批次版本和确认版本。HTTP 测试按同样参数先校验遗漏和错误版本各 409，再登记本人原单，正确版本 200、原单 accepted、文件 pending，画布退出后的任务历史逐项不变。未另跑独立画布浏览器。
- backend 下用本树 .venv/bin/python -m pytest -q 运行 tests/test_independent_canvases.py、tests/test_image_source_assets_api.py、tests/test_file_deletion_api.py、tests/test_files_catalog_api.py、tests/test_generation_canvas_images.py，99 通过 7 跳过。追加来源错配和本人清单断言后重跑前两个完整文件 58 通过 4 跳过。另用 bash /private/tmp/jf12-fixind-run 在空库 s12bfixpy.BvqXzN3f（33296、39396）迁移，前两文件及 tests/test_file_access_api.py、tests/services/test_task_files.py 82 通过。该轮在追加断言前，应用代码一致。uv run pylint app 误用宿主旧 astroid，visit_typealias 失败，明确选用本树 .venv/bin/python -m pylint app 得 10.00/10。
- S02g.2 第 20 票新增核对 Task.id、initiator_user_id、project_id、target_type、target_id、is_legacy，TaskOutput.task_id、file_id、delivery_status、ordinal，CanvasRunNode.id 与 FileItem.storage_key。切表后同版复验本人权限、异常来源、无确认与重放。未改变任务公共字段、写入、领取、终态、迁移或 API 参数。S01b 仍按本人批号、文件身份及业务回执核实，不读 Trace。
