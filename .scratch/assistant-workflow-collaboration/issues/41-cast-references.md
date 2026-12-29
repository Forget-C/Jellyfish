# 41: 两路造型与局部替身

**What to build:** 按实际参与者和动作只换窗右素材，保留其他位置，明确不用时停止自动补图。（S11 用户故事 34、62、64）

**Blocked by:** 09, 40

**Status:** ready-for-agent

**规格对照**　F-02

**验收边界**　真实浏览器经公开 API、隔离 MySQL、文件存储和实际 Worker。核对同次运行的预期、实际材料、收件及业务重读，助手推理、制作与验收分别计数。仅用合成资料，外部模型及媒体请求限本地受控提供方。

- [x] 分别用候选建档及跨项目引入两路真实造型，在同人同场多个参与位置指定局部替身，只替换窗右动作的素材。
- [x] 按参与者、镜头或片段、本场及适用默认依据核对实际落点，其他动作和原演员档案不变。
- [x] 明确不用时不补默认图，指定原件失效或存在歧义时不换图，重读选用与正式引用相符。

## Comments

在 `41b0930a7` 核对 09 的按位置引用和 40 的明确绑定。沿用 40 已验的明确选择范围，不以此签收撤权重绑。先在同一次真实浏览器旅程中保存窗右接表新图，经方案助手、Deep Agents 和 shot-staging 核对本地模型两次实收，再独立重读方案、演员、首交与增量、正式引用、任务及生成原件。选角和换图均在标准入口人工确认，未授权助手改原档。

首轮复制前端依赖的相对链接失效，修正隔离副本。首次浏览器合跑把图片和助手提供方混用，候选建档停在受理未知。启用既有 CANVAS_DIRECT_CHECK 分离本地受控端后，首次业务断言失败在窗右新图虽有“表情”用途却缺少顺序。现仅在本位置已获准读取的造型详情带入保存的顺序。跨项目路线第一次完成翻窗实收及下载时，助手记录已显示任务与输入，尚未显示输出编号。增加等待同次运行输出可见，保留任务、原件和正文断言。

在无业务配置的隔离树，使用 Node 24、Chrome、ffmpeg、一次性 mysql:8.0.39 和合成图片与视频。逐轮设置独立 TMPDIR、JELLYFISH_BROWSER_OUTPUT、CANVAS_TEST_PYTHON、CANVAS_BROWSER_MYSQL_STARTUP_MS=180000、CANVAS_BROWSER_DATABASE_URL。回环库端口和库名前缀依次为 27401、27411（jellyfish_check_s10b74_），21201（jellyfish_check_s10b12_），21301（jellyfish_check_s10b13_），每次建新空库。从仓库根复验以下命令。

```sh
node front/tests/planCastingDelivery.mysql.mjs --casting-journey --assistant-casting
node front/tests/planCastingDelivery.mysql.mjs --casting-journey --assistant-casting --library
node front/tests/planCastingDelivery.mysql.mjs --withdraw
node front/tests/planCastingDelivery.mysql.mjs --library --exit-source
```

逐级撤回实测建档 1、制作 8。核对本次、片段、本镜、本场和主图、视角默认、唯一形象。明确不用的运行 6ed69fc0 无图，多解、读取失败和失权无自动补图。跨项目失效专项制作 6，缺失原件拦截，取消后 641d24ca 只发文字。两专项各分析 1、验收 0，未启用助手推理。

四轮均退出 0。候选方案 1e17d5ae 修订 24、跨项目方案 e9cb22d7 修订 25。窗左原图与窗右新图分别为 dfb6e28c / 66666355、4d87889f / b0dd766b，正式引用各为 3 / 1。两路均只在翻窗使用阿武，窗左其余四动作保留林雨。助手均仅实收指定接表成员、表情及顺序 2，未收到旧成员及已撤成员。方案演员原档与其他位置重读不变。两路各分析 1、助手 2、图片制作 1、视频制作 2、验收 0，另候选建档 1、副本建档 0。图片运行 6ffbf093、ad3a41e5，副本双主体与翻窗运行 7f3200f2、d951ebc9。撤销仅恢复一个镜头，重检未重发。仅证正文、位置、顺序和参考图字节，不推定真实模型逐秒执行质量。

S01b 可按上述方案、文件、画布 71501e63 / ec124ab0 和运行查回。未读 Trace，无新增任务入口、公共模型、迁移或 OpenAPI 变化。前端 typecheck、两脚本语法和 git diff --check 通过。后端 tests/directing/test_plan_replay.py、tests/test_canvas_assistant_skills_api.py、tests/test_delivery_cast_updates.py 共 22 项通过。PATH 无 uv，以同一后端解释器执行 python -m pylint app 得 10.00/10。保留既有 Vite 样式与动态导入、Node 弃用提示。
