# 27: 固定图片与动态来源

**What to build:** 修改主图、默认演员及视角后仅显式动态位置随动，解除来源后提示重选。（S05b 用户故事 39、45、71、72、73）

**Blocked by:** 16

**Status:** ready-for-agent

**验收边界**　通过真实浏览器与公开 API，使用合成项目、隔离后端、MySQL 和文件存储。核对用户操作、正式回执及独立重读。常规选择、查看和保存不发起生成。

**规格对照**　D-01、D-02

- [x] 在可比较的位置保存一张新选固定图及一处明确跟随资源的动态引用，显示各自来源和实际结果。
- [x] 分别更换档案照、角色默认演员、常用造型、主图和视角默认，追加同角度成员。固定用图和当时依据不变。
- [x] 按声明的动态来源重新读取，只有适用动态位置随动。来源解除后提示该位置重选，不回退到其他演员或套别。
- [x] 复核已有固定任务依据与未修改位置保持原值。缺乏真实受理记录时单列该项，不能用当前预览代替。

## Comments

### 27 角色固定用图与原有场次动态引用

从 `9eac0122f` 建树，同步 `4eac664d6`、`caae752ee`。保留新版禁止新建角色动态来源的约束。已有卡片解除来源时，编辑器现在就地提示重新选择场次资源或改用固定图片。未改引用解析、任务消费或选图顺序。

- 复跑沿用 [S05a.6 存量样本](../../person-asset-integration-acceptance/evidence/31.md)。在独立票树创建 `front/.t27-old`，运行 `git archive fe6727577 backend front/tests/browser-runtime.mjs | tar -xf - -C front/.t27-old`。设置 `S05A5_DYNAMIC_TREE="$PWD/front/.t27-old"`、`CANVAS_TEST_PYTHON`、回环独占空库 `CANVAS_BROWSER_DATABASE_URL`（库名前缀 jellyfish_check_s05b_t27）、`CANVAS_BROWSER_MYSQL_STARTUP_MS=180000` 和独立 `JELLYFISH_BROWSER_OUTPUT`，执行 `node front/tests/sceneCharacter.mysql.mjs --dynamic-look`。Chrome、Node 24、MySQL 8.0.39、合成文件、实际 Worker 与受控提供方。旧版只向同一合成库提交一次历史画布文档，后续操作及核对均走当前版本。
- 证据目录 `/private/tmp/jellyfish-s05b-evidence/27`，各轮压缩校验见 archives.txt。run_DHoYTS 直接新增角色动态卡返回 422。run_qLHIPR 探查道具时将保存回执误作完整文档，已按回执修订另读。run_um20ed 追加后原成员序号变化，校验改按文件和成员编号。失败后事件流未结束，向本轮进程发中断触发退出，后续在等待记录前断开长连接。run_5eruJ3 修正把设置默认前的两个标记当作固定依据的断言。run_gC5qcA 已阻止缺图编译，编辑器只有缺图说明，未提示重选。
- run_qDXMLZ 方案 f8c8c723 的护士 s1/p1/i1 选用工装右侧第二张 7e76a785，文件 2f32f596，用途“递水姿势”。另在同项目旧场次画布 b8a0a631 保留林渡动态主图。张晨档案主图、护士默认演员、常用套、工装主图及右侧默认逐次修改，再追加同角度第四张。每次独立重读整份方案、画布文档和实际编译用图。固定位置与其他位置均未改，林渡仍为原红图。仅将动态对象显式改选另一资源后变为蓝图，解除后编译指向 ref 要求重选，编辑器无图并提示重选。见 fixed.png、object-browser-image.png、costume-image.png、cleared.png。
- 显式提交护士夜班套任务 1601d778，成功后与全部变动后独立读取的 look_basis 一致。受控图像服务仅收到这一次请求，提示词与预览相同，单张输入和原张晨档案照逐字节一致。选择、查看、保存无新增生成。此任务验证定妆照生产依据，不外推至下游分镜生成。
- 同步 31 后 run_IHgiJm，方案 e27d5a4a、角色 705e291e、成员 6f49a6af、文件 45d4a378、任务 18bc5278、画布 e7338e28 全程复跑通过。1440×900 和 390×844 解除状态均无替代图，窄屏提示完整，见 cleared.png、narrow.png。前端类型检查与差异空白检查通过，涉及文件 ESLint 无错误，保留既有三条 console 告警。仅跑本票浏览器专项，未跑工作台完整套件和多主题矩阵。
