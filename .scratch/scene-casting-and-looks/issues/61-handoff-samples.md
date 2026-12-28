# 61: 复建来源与退出样本

**What to build:** 用公开步骤复建双来源、替身、跨场及来源退出样本，列明分镜、交付、制作与文件联验条件。（S05b 用户故事 50、79、95、96、97、98、99、100）

**Blocked by:** 53, 54, 55, 60

**Status:** ready-for-agent

**[演员命名补充](../../../docs/development/design/person-assets.md#演员资源命名)（N1～N12）**　明确分别复建甲、库、乙同名，乙内两份同源异名。标明选中哪份及独立图片去向，不能以同名创建成功作为项目内样本前置。

**验收边界**　使用合成资料，由公开入口复建并交叉重读。仅验证 S05b 交出的实际依据，镜头与片段、画布、制作和跨模块历史释放由相应阶段另验。

**规格对照**　G-04、G-05、H-04

- [x] 整理不依赖固定编号、临时库或私有链接的公开复建步骤，包含候选建档、跨项目引入、局部替身、跨场选图及创建来源退出。
- [x] 按接收方视角从公开入口复建，核对同图不同人、不同图、失效重选、实际删除来源场次与放弃草稿后的保留结果。
- [x] 为 S09a、S09b、S10b、S12b 分别列明可用依据、限制、反例和待验证消费行为，保留明确指定优先及同图不同用途的要求。
- [x] 注明真实版本、权限、实际到达处与受阻位置。原 US80 的场次、草稿和画布结果分列，不借样本重建签收下游。

## Comments

### H-04 接收方独立复建

[复建步骤及下游核对表](../evidence/61.md) 与 [60 的逐位置交接](60-participant-handoff.md) 配套。起点及本轮浏览器实测版本 `167bbc1c0`，默认租户管理员，Node 24.22.1、Chrome、独立回环 MySQL 9.0 容器和文件目录、真实后端及 Worker，受控图片和身份回复。仓库根目录运行下列入口，每轮设置只读 CANVAS_TEST_PYTHON、PYTHONDONTWRITEBYTECODE=1、独占 CANVAS_BROWSER_DATABASE_URL（空库名 jellyfish_check_s05b_t 加相应入口票号和自定后缀）、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000、独立 JELLYFISH_BROWSER_OUTPUT。55 使用 CAST_PORT=32761。证据根目录 `/private/tmp/jellyfish-s05b-evidence/61`，各轮保留浏览器、受控端、命令日志和截图。大响应以 SHA-256 引用同轮首次完整内容，日志压缩经 gzip -t 和解压逐字节比对，见 archives.txt。临时记录改动见 trace.patch，未带入产品。

- 55 候选 run55_u8YUoN，`node front/tests/planCast.mysql.mjs --trace --source-remake`。任务 7dae77e3 的 792779ed 建江涛 79c340fd，方案 1e71e108 修订 4 明确选用，6 换张晨。实收 1 次身份、6 次图片，含候选。
- 55 引入 run55_JDorGE，`node front/tests/planLibraryCast.mysql.mjs --source-remake`。甲 cd1a2616 入库 9df0f56d，乙 b200409d 修订 4 选 f0add541，5 明选第一次导入的 568f2768，7 换张晨。档案成员 2、3、6、7 与四个独立文件逐份核对。实收 1 次身份、5 次图片。两路均到青年林渡实际出镜、原套补图、新版重制、原套试做、项目与任务重开，场次仍选原正面。未以候选或档案照替代套内图。
- 22 `node front/tests/twoParticipants.mysql.mjs --trace`。60 的第二张原为主图，故另验改主图。run22_lnZT6v 输入顺序 0 后立即读禁用状态失败。临时等控件呈现 aria-invalid 后保留原断言，run22_kyXEnW 通过。方案 de6b5dfe 修订 12 将青衣主图改为另一成员后重开，右侧第二张 c605727f 文件 749c233c 仍用于门左递表 1、窗左手势 1、窗右表情 2。门右接表 2 用白衣正面 c0386ca1。四处正式引用和原件均已核对。
- 复核 60 原始浏览器响应与独立读取，见 review2.log。首版 review.log 未兼容未选角时省略 plan_cast，改为按缺项读取。60 起点 8945259b4 至本票起点生产代码相同，沿用同环境 run13_8xeZw7 修订 6 的翻窗条目阿武、前后林雨、另一场江涛及 run28_kv4yzZ 修订 5 至 6 的待保存成员失效 409、原图 ad6f24df 保留后明确重选 2cc9d8c3。翻窗落地原为一条，未在 S05b 推断片段切分。
- G-04 原 US80 创建场次 run53_KNxHcQ，`node front/tests/sceneCharacter.mysql.mjs --exit-look`。a59ccc8e 缩范围仍两场三处，整套同步后仅第二场，留档 ec4112c6 未变，套 daf969fd、成员 75fcc2ad、文件 e4fa9a33 两处重选，项目重开原件相同。身份实收 1 次。
- G-05 原 US80 创建稿 run54_uiTprd，同一入口 `--discard-look`。编辑中放弃 409，退出后无任务及隐藏引用，放弃 28dec241 后重读 404。目标章方案 444622e3 不变，套 87f2d46d、成员 457e2fe3、文件 64533aaf 可重选，使用 2、1、0、1。身份实收 2 次。两种退出和 22 的常规选用未新增生成。原 US80 画布退出和历史释放待联验。
- 本票交接独立样本。两种来源各自与同场双人、非主图和局部替身组合后的分镜、画布首次及增量、实际制作和跨模块释放均未执行。未验证真实质量。集成 fd85e6039 的项目默认预填只在存在相应安排并提交时启用，以上未设项目故事默认，未在该集成版本复跑。
- 快进同步 73c19c476，核对 58 改为列表共享项目默认演员并在弹窗复核，未改套内图或局部选角读取。本票浏览器结果限上述实测基线。文档相对链接、脚本入口及差异空白检查通过。

### 第 61 票 · 方案 B 来源复核

- [x] 依据第 55 票 run_BQA73n、run_cO57na 修订双来源步骤。旧版 run55_u8YUoN、run55_JDorGE 中依赖同项目重名成功的路径作废，原记录和勾选仅留作历史。引入轮先选乙江涛替身，再明确改选乙首份江涛。四份独立档案的去向见[现行复建表](../evidence/61.md)。
- [x] 在 `afba05267` 核对与第 55 票实测起点 `f31cc71d8` 的 backend/app、front/src 无差异。读取 `/private/tmp/jellyfish-s05b-evidence/n55` 两轮 browser.jsonl.zst、backend.log.gz 和 test.log.gz，逐项复核 10 个任务提示词、原件顺序及字节和任务回读，输出与各轮 verify.txt 一致。复核脚本和两份日志在 `/private/tmp/jellyfish-s05b-evidence/n61`。本票复用原始实测，未另启浏览器。[第 14 票](14-library-selection.md)、[第 35 票](35-supplement-look.md) 为独立旁证。
- 局部替身、跨场和退出沿用原实测版本。双来源与这些场景的组合、下游消费、画布退出和历史释放仍待联验。
