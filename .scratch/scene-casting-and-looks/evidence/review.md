# S05b 审查修复复验

在独立工作树从 `10b4671ea` 复现，界面和服务修复为 `051cf406e`。沿用规格中已确认的 Chrome 用户操作与公开接口交错两类入口。每轮使用独立 MySQL 9.0 容器、合成项目、隔离媒体目录、真实 Worker 和本地受控外部服务。未扩展授权体系，未验证 S09b 交付。历史验收另存，本轮不计入四十组布局或保留率分母。

## 行为与实收

- `projectCasting.mysql.mjs --lost-modes` 在 `run_CfHKb5` 中拦下旧窗仅出声的 PUT，新窗接管并修改另一场，再中断旧窗请求。旧窗 GET 200 后未提示失败。修复后 `run_aSuGRf` 中新窗保存结果与重读一致，旧窗提示失败并保留仅出声勾选。回执区分沿用与显式集合，按集合比对，也核对单独制作媒介物件。
- `projectCasting.mysql.mjs` 的 `run_8R4WBb` 在项目默认确认时中断一次请求。原选择和前后对照仍在。另一入口改默认后，原地重试得到 409，重读后重新打开变更预览可见老年版到替身，确认后 200。独立重读项目候选、两套方案、另一阶段及演员默认均符合预期。此前复现轮受导航或重载打断，未取得此项修复前的完整失败断言。
- `defaultAdoption.mysql.mjs` 的 `run_6tq8cg` 倒拍后找不到剧本第三场的预勾选项。修复后 `run_9mVM4M` 将第三场提前并排除第一场，预览仍显示第三、第四场。保存顺序为 3、2、4、5、6，只有 p2、p3 采用对应，重开与回执一致。
- `planCast.mysql.mjs` 的 `run_7DKtHD` 删除乙方案演员并按其改名后的名称重建，原编号仍未标失效。修复后 `run_pilJcn` 的乙方案 63f31400 修订 3 保留江涛（2）和 2c7b3e80，回读标为不可用，390 像素宽重开提示重选。明确选用重建演员 4f2f86a6 后修订 4，甲方案 341b0134 未变化。真实制图任务 fca1db52 的受控图片请求与身份分析实收见 backend.log，选角和重开未触发额外生成。
- `sceneCharacter.mysql.mjs --look-photo --bring-look --cross-look --selective --recheck` 在 `run_LWA2aF` 默认显示两处美术明细。修复后 `run_gdOpiW` 中两场三动作默认折叠，390 × 844 下逐项进入首项、勾选、转第二项、返回总览，焦点回到入口，展开后勾选仍在。换角和修改共享描述导致保存冲突时，仅仍有效的位置保留勾选，手写用途可恢复。重选保存至修订 11，重读核实未选位置与另一方案未变。移除来源图后禁止提交。

- 同一入口去掉 `--recheck` 的 `run_IFFUXD` 覆盖取消、单项提交、恢复原图、两场批量提交，以及重复目标、错误位置、对象错误和来源改名被拒。取消与拒绝后独立重读不变。明细切换通过逐个打开剩余入口校验，按每次打开的序号保留窄屏截图。

## 复核方式

证据根目录为 `/private/tmp/jellyfish-s05b-evidence/review`。按轮保存 runtime.log、backend.log、browser.jsonl 与阶段截图，日志压缩为同名 .gz。checks.txt 记录浏览器响应摘要引用校验，archives.txt 列出通过 gzip 完整性和原件逐字节校验的归档。浏览器跳转或关闭时无法取得的响应体有对应错误事件，未补造内容。受控端实收只在临时测试插桩中记录。运行脚本使用独立前端缓存、只读 Python 环境和 `--trace`，慢启动时改用容器内存盘，并把浏览器导航超时延至 90 秒。

`run_W9qTxR`、`run_Ygfxyj` 受生成客户端时的页面重载影响。`run_7fO2SA` 缺少跨场入口参数，仅走基础路径。`run_a4Whq9`、`run_IJ15Sj` 后端启动超时。`run_MBP3US`、`run_YAnJpC` 导航超时。`run_hmCdhD` 逐项切换成功，展开明细时定位器按变化后的按钮下标查找失败，改为依次打开剩余首项。上述轮次全部保留，不作为通过依据。

矩阵脚本的图片预览与局部修改同属按钮，`35eb3412d` 按套别和图片序号限定预览。矩阵结果另记。

当前树后端监听 127.0.0.1:8000 时运行 `pnpm --dir front run openapi:update`，对比解析后的 OpenAPI 仅 PlanActor 新增失效标记和说明。已通过前端 typecheck、变更组件 ESLint、后端全量应用 Pylint 及 git diff --check。后端 Pylint 使用 `uv run --no-sync pylint app`，关闭共享环境同步与字节码写入。

后端运行 `uv run --no-sync pytest -q tests/agent_validation/test_plan_actor_photo.py tests/agent_validation/test_shooting_facts.py`，20 例通过（pytest-target.log）。两文件覆盖具体动作选图、同名不同参与者、仅出声后选图失效及共享形象下的独立位置。最初扩展到 42 个 shooting 和 plan 文件时，沙箱拒绝回环服务绑定端口，138 条失败与错误均为 PermissionError（pytest.log、pytest-debug.log）。获得回环权限后宽范围重跑通过 4 例，因集成已有宽范围验证而主动停止，未完成其余用例（pytest2.log）。本轮仅以上述 20 例和浏览器复验计入通过。

## 窄屏长套名复验

`944ec6eeb` 的 `run_zwtbSH` 用 390 × 844 的 Chrome 选择“晚宴海岸医院急诊室夜班护士长特别出演蓝色礼服”。逐项勾选第一项并返回总览后，“采用新图”文字右缘为 455.70 px，超过容器右界 358 px，见 summary-1.png。修复 `2059ebc33` 仅允许两侧名称省略。重跑 `sceneCharacter.mysql.mjs --look-photo --bring-look --cross-look --selective --trace` 的 `run_B8XP3Y` 检查两种状态文字边界、总览宽度、焦点与勾选，取消、恢复和跨场批量保存均通过，独立重读方案 498b263d 至修订 11。两轮均按上述规则归档。组件 ESLint 和 typecheck 通过，后者提示本机 Node 18 低于项目要求，浏览器用 Node 24。四十组布局另行复核。
