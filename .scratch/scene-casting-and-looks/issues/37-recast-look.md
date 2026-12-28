# 37: 换角重制与原套试做

**What to build:** 明确新人档案照后衍生或在原套试做，旧图只按指定用途参与。（S05b 用户故事 39、62、66、67、70）

**Blocked by:** 20, 29, 34

**Status:** ready-for-agent

**验收边界**　从真实浏览器经公开 API、隔离后端、MySQL 和文件存储进入，生成使用实际 Worker 与本地受控图片提供方。核对预览、实收、目标和重开，不调用真实模型。

**规格对照**　E-05

- [x] 从旧人套别发起按新人重制，明确新人档案照、适用说明、服装道具以及是否主动带入旧图。
- [x] 分别按默认建议衍生新套和明确在原套试做，对照目标角色、套名与逐图演员，旧成员不改记为新人。
- [x] 核对带入与不带入旧图两次受控实收，只有明确选中的旧图按指定用途发送，不能作为新人的正式档案照。
- [x] 比较新旧套和原场次已选图片，未经另行选用不自动替换。原套试做后可辨认混合人选。

## Comments

### 37 从本次出镜的选角差异重制

起点 `5487638fb`，同步至 `b5034bf59`，实现 `dc138bac0`，`f31015e69` 同步 `528d053de`。重用项目端的衍生表单、档案照核对和原套试做。衍生请求显式核对项目默认演员快照时可用项目内另选的人选，省略时仍须为当前默认。原套试做沿用原套文字，服装道具参考图和旧照片须主动勾选。两种结果都要另选。

根目录用 Node 24.22.1、Chrome、隔离 MySQL 8.0.39 容器空库、独立文件目录、本树后端与实际 Worker 运行 `node front/tests/planCast.mysql.mjs --remake-look`。设置 CANVAS_TEST_PYTHON、CANVAS_BROWSER_DATABASE_URL（回环独占库 jellyfish_check_s05b_t37）、CAST_PORT=32237、CANVAS_BROWSER_MYSQL_STARTUP_MS=120000 和各轮 JELLYFISH_BROWSER_OUTPUT。合成章节及色块，仅外部依赖使用本地受控端。证据根目录 `/private/tmp/jellyfish-s05b-evidence/37`。

- run_kzUpV4 首轮进入原套试做，找不到新套名称。run_4mosQq 两种目标生成、实收和重开均通过，窄屏截图处于进场动画，改为截图时结束动画。
- run_KbcqZq 方案 16f47125 修订 5，青年林渡 30b5b2f1，项目默认张晨 16179108，方案另选候选建档的江涛 f9f6b657。原工装 0b4a3003 的正面、侧面均为张晨。省略默认快照、错误空快照、异项目演员分别返回 409、409、422。
- 1440×900 衍生新版 701a46cc，选择巡夜工装、夹克和眼镜，不带短发。任务 91417dbb 仅收到江涛档案照 6d12747c，发布 b6e9f7e0。390×844 原套试做 f35c1a66 另勾一张旧图 7d5245e8，仅作造型参考，发布 d04226e2。两次核对预览编号、提示词全文、逐图用途、原件字节、目标角色及套名、任务归档与成员。原套两张图和默认标记不变，追加图为江涛，套内显示多人。方案两次独立重读不变，重开仍选张晨正面。江涛档案照仍只有原件。见 derive、remake、narrow、trial、mixed 截图。
- run_bOzwWD 用独立库 jellyfish_check_s05b_t29_37 运行 `node front/tests/sceneCharacter.mysql.mjs --mixed-actors`，阿武局部换角进入原套试做准备，未外发图片。
- run_t6Q1ye 合入 38 后再跑通过。方案 40a23af8，新套 889e75be 任务 d82f22f1、原套 6c1ca285 任务 7d2a022d。档案照 429d2288 两次实收，旧图 7f28e133 仅原套试做实收。共 3 次图片实收，含上游候选 1 次。未测真实质量、实际费用、跨项目引入或真实设备。
- 五轮 backend.log、events.jsonl 和 run.log 均在进程退出后按轮 gzip 归档，逐个通过 gzip -t 及解压字节比对，路径见 archives.txt。临时插桩、媒体、缓存及容器已清理。浏览器中断及无正文响应以事件错误记录。
- 本树后端回环 32437 运行 pnpm --dir front run openapi:update，恢复脚本端口，剔除生成器额外空行，核对契约仅 DeriveLook 增加字段。test_look_confirmations.py 5 项通过，Pylint 10/10，前端类型检查、三个组件 ESLint、合入后入口语法检查与 git diff --check 通过。
