# S05a.6 审查反例与隔离复验

基线 `b301f5d58`，测试修复 `9831749d3`。[规范报告](review-standards.md)和[规格报告](review-spec.md)保留审查时的静态判断。仅改前端测试与验收记录。沿用 [01](01.md) 的合成管理员与运行器，独占回环 MySQL 8.0.39 容器，每脚本独立库及临时存储，实际 Worker、本地受控提供方、单个无头 Chrome 串行。各轮从空库按链接票据路径重建，不混用编号。以下标识取前八位，SHA-256 取前十二位，脚本比较完整摘要或字节。

## 反例与修正

- [36](36.md) 的 `S05A3_LAYOUTS=typo` 原先退出 0，零组合、零调用。改为在启动前拒绝每个未知键，完成后逐个核对已通过和请求的组合。单独 typo 及有效键混合 typo 两次均以 Unknown S05A3_LAYOUTS key 退出 1。四个矩阵共用[组合枚举](../../../front/tests/personLayouts.mjs)，保留各自键格式和触控、键盘策略，补充夹具说明，换角检查改名 checkCastLayouts。
- [16](16.md) 原夹具在下载对照后只有 2 种摘要，预期 4 种。四个任务均已归档且已执行两次正式采用，失败发生在最终实收清单核对前。逐张已匹配受控响应，不据此反推原轮次总调用。[18](18.md) 六笔只有 1 种摘要，已核对六创零文字、乙五次预览及实际输入。反例使用 Node 25.9.0，均退出 1。
- 改用既有 LOOK_ANGLE_FIXTURE 和 RECORD_IMAGE_DIGEST。实收序号从 1 开始，PNG 宽度为 80 加序号，高 96，绿色分量随序号变化。16 先按两条正面提示词阻塞，再依次放行第二批和第一批。按批次、任务序号锁定各自预览，核对执行提示词对应的提供方响应摘要、第一次下载及另一端重读。下列行按归档检查顺序列示，实收序号单列。修后四次各一张，gpt-image-1，无参考，文字零，文件正式使用依次 0、1、0、2，江涛背面为主，成员 1、2。原先的双端回执、失权及新建议断言保留。
- 18 串行每次只增一笔，按甲制服、乙雨夜、工装补图、局改、新套、试做核对，下载和响应摘要一致才将字节留作局改依据。关闭后重读甲任务及乙三套，对照生成文件字节。乙二仍为异名。
- [02](02.md) 在建档、建套、改主图后新增原页关闭断言，原流程失败，项目 2cba3519，角色 828d1d62，确认图片与文字调用均为零。现于最后一步传入快照，关闭操作窗口与同轮对照窗口的上下文，断言已关闭，才由新上下文发起公开读取。逐项重读后再核对受控实收未增。[07](07.md) → [17](17.md) 的重读移至另一端撤选和迟到交付之后，最终默认演员为空，原五张和迟到一张均核对。
- 与本次反例分开保留[16 原失败](review-before16.md)、[18 原失败](review-before18.md)。前者两轮缺完整实收，后者可证四笔及部分明细。45.5、46.3 均缺证，不借复验填补。

## 运行入口

复验 Node 22.21.1，同版后端虚拟环境。前端锁定依赖离线安装通过。定向 ESLint 首次因 36 脚本 JSON 导入语法解析失败，改用其他矩阵同款文件读取。全矩阵启动时仍用原 JSON 导入，后续有效子集与无效键用相同语言包的新读取方式。定向复查 0 错误，保留五处 console 警告。typecheck 通过。浏览器保留 Vite CSS 嵌套、动态导入分析和 Node 弃用提示。

```sh
pnpm --dir front install --offline --frozen-lockfile
export CANVAS_TEST_PYTHON="$ORIGINAL/backend/.venv/bin/python"
run=.scratch/appearance-candidate-generation/evidence/run.sh
S05A3_LAYOUTS=typo node front/tests/portraitListLayouts.mysql.mjs
S05A3_LAYOUTS=683x384-en-US-mist,typo node front/tests/portraitListLayouts.mysql.mjs
bash "$run" personCandidateRace portraitListLayouts
bash "$run" manualPortraitJourney appearancePartial
S05A3_LAYOUTS=cast bash "$run" copyRemakeJourney
S05A3_LAYOUTS=candidateRecovery bash "$run" candidateLookJourney
S05A3_LAYOUTS=actorUpdate bash "$run" copyRemakeJourney
S05A3_LAYOUTS=683x384-en-US-mist bash "$run" portraitListLayouts
pnpm --dir front exec eslint tests/{actorUpdateLayouts,appearancePartial.mysql,candidateLookJourney.mysql,candidateRecoveryLayouts,castLayouts,copyRemakeJourney.mysql,manualPortraitJourney.mysql,personCandidateRace.mysql,personJourneyReopen,personLayouts,portraitListLayouts.mysql}.mjs
pnpm --dir front run typecheck
```

反例先运行 typo 的完整浏览器入口，再运行 personCandidateRace 和 copyRemakeJourney。上面列出修后单项复建方式。实际第一次复验队列先跑手动旅程的闭页反例，再接乱序和列表，故整体退出状态包含手动反例。

## 逐笔记录

### 原夹具反例

- 创建 48647994，批次 c06c8581，请求 未打印，任务 c866b7ba、32261741。
- 创建 48647994，批次 d637aa57，请求 未打印，任务 f4160de2、782ad631。
- LEFT 实收序号 2，32261741 → 445006b9，宽 92，摘要 c10a773b272b。
- BACK 实收序号 3，782ad631 → 5c81f1a8，宽 92，摘要 c10a773b272b。
- FRONT 实收序号 4，f4160de2 → 56c8bdd2，宽 91，摘要 b70c855c4e39。
- FRONT 实收序号 1，c866b7ba → 40a44b10，宽 91，摘要 b70c855c4e39。
- 江涛 61ce8531 采用 5c81f1a8、40a44b10。
- 江河 daef6d6b 采用 40a44b10。
- 输出 05899751 → 88477235，摘要 2d2fd0eeb8cb。
- 甲角色 2cf616d2，制服 dad6b382。
- 雨夜，预览 5614024d，请求 c5e03f34，任务 891b8c2a。
- 演员 0a006abb，套 4419d19e，成员 8ade0fa2，FRONT，提示词 20fc4cd13ac8，参考 identity 297f6630。
- 输出 891b8c2a → 4b2ef347，摘要 2d2fd0eeb8cb。
- 工装，预览 06b5928c，请求 74b49ea3，任务 4193de7e。
- 演员 0a006abb，套 e020dff1，成员 8e4f3c92，LEFT，提示词 31785054ca4d，参考 identity 297f6630。
- 输出 4193de7e → 151a3f1f，摘要 2d2fd0eeb8cb。
- 工装，预览 fe4ba0f8，请求 251ef555，任务 157b8f80。
- 演员 0a006abb，套 e020dff1，成员 116871ef，LEFT，提示词 b13ba3984e6e，参考 design 151a3f1f。
- 输出 157b8f80 → 8fe0895b，摘要 2d2fd0eeb8cb。
- 工装 · 张晨，预览 1539bf7b，请求 5d1d7708，任务 4b5e41c2。
- 演员 8329f47b，套 66dc7047，成员 05bb6d22，FRONT，提示词 23e3465dfb26，参考 identity 5e27ffc2、costume 0959bbf0、prop 86770022。
- 输出 4b5e41c2 → 7ea49f9f，摘要 2d2fd0eeb8cb。
- 工装，预览 522d2246，请求 cddfd964，任务 9e09bcb5。
- 演员 8329f47b，套 e020dff1，成员 15525bc9，FRONT，提示词 0127616c3917，参考 identity 5e27ffc2、design 89e4896b、costume 0959bbf0、prop 86770022。
- 输出 9e09bcb5 → 839315b3，摘要 2d2fd0eeb8cb。

### 乱序复验

- 创建 f00f09c2，批次 7c7bc9e5，请求 325a7bbd，任务 b4edd615、39257786。
- 创建 f00f09c2，批次 0b62af7b，请求 5adcde92，任务 3a47f817、893bbaa5。
- LEFT 实收序号 1，39257786 → ef863cf1，宽 81，摘要 76717cd52070，提示词 c9e62e4e1e2f。
- BACK 实收序号 4，893bbaa5 → f488c167，宽 84，摘要 da89810a0eea，提示词 ad0111c4d35a。
- FRONT 实收序号 3，3a47f817 → 0dd640ef，宽 83，摘要 8c079a85c836，提示词 c2ba2e7d59cc。
- FRONT 实收序号 2，b4edd615 → 9d7b322c，宽 82，摘要 e2ac735cf9f4，提示词 8f509dc6170e。
- 江涛 62065f83 采用 f488c167、9d7b322c。
- 江河 0f01cc0f 采用 9d7b322c。

### 手动和中断闭页复验

- 手动项目 9ee537ac，演员 15f8036e，成员 2～5 的正、右、右、背原件依次 09e25eaf、f5d76762、f0b53209、f1402807。角色 e5c571d8 工装 423415d8 的成员 4c053173 使用第二张右侧。闭页后成员、套图、文件位置和下载检查通过，图片和文字均零。
- 中断组先发独立未采用候选请求 2c722f0d，正面 112e84fd → 972a878e，侧面 d7270081 → b64b3440，背面 e71200c5 失败后仅补 86a3bcf5 → c12ff7e6。另发首图建演员 a5a67c2b，补档请求 ac0a2711，正面 ed5bcdba → 8b06335e，侧面 225673e9 → dd7632a7，背面 16ec07e9 失败后仅补 9a443f43 → 27a171d9。闭页重读补档三份输出及成员、使用、下载通过。两组各四次加首图共九创零文字，调用清单不变。

### 引入复验及换角矩阵

- 输出 0d251d60 → 70d22b4e，摘要 76717cd52070。
- 甲角色 f2c1e412，制服 5b16fc50。
- 雨夜，预览 bf53c167，请求 64c2e95a，任务 43572e10。
- 演员 6d7691d5，套 4a10d4db，成员 fbedf1f8，FRONT，提示词 20fc4cd13ac8，参考 identity 0983c15c。
- 输出 43572e10 → 3da0f2c5，摘要 e2ac735cf9f4。
- 工装，预览 a810ba7e，请求 c616698c，任务 c1ccbb50。
- 演员 6d7691d5，套 653b0eb5，成员 c8e9242e，LEFT，提示词 31785054ca4d，参考 identity 0983c15c。
- 输出 c1ccbb50 → eb5bdd47，摘要 8c079a85c836。
- 工装，预览 6c20b47c，请求 90e5103c，任务 4b7f0893。
- 演员 6d7691d5，套 653b0eb5，成员 263671d1，LEFT，提示词 b13ba3984e6e，参考 design eb5bdd47。
- 输出 4b7f0893 → 0c4ef6b2，摘要 da89810a0eea。
- 工装 · 张晨，预览 5d49e895，请求 fe4d3d3d，任务 5e7f4b09。
- 演员 8ef725be，套 55fa6916，成员 8c45a209，FRONT，提示词 23e3465dfb26，参考 identity 3988a99f、costume 65d75c15、prop 91c7c9bc。
- 输出 5e7f4b09 → 33cfb8ae，摘要 35b27e8b9866。
- 工装，预览 8a5b29ce，请求 e07e1da0，任务 8bb51b2a。
- 演员 8ef725be，套 653b0eb5，成员 961dfe9c，FRONT，提示词 0127616c3917，参考 identity 3988a99f、design 4b46c7f8、costume 65d75c15、prop 91c7c9bc。
- 输出 8bb51b2a → abc36105，摘要 8c303abb6284。

本轮甲 a9fc2428、乙 6d7691d5、乙二 ea333090、张晨 8ef725be。闭页重读乙角色 c01ea95a 的三套、四人档案及甲任务，六次图片、零次文字，原件摘要与下载一致。局改实收为上一步已核实的 eb5bdd47。

### 候选恢复及闭页复验

候选项目角色 56f9c605，江涛 115f636d。e11842bf → 0ab4f355、5b4c3ff2 → 750c54c8 采用，e50b8a5f → a5b84328 留历史。选角仍为张晨时在原页核实两套五图。随后另建多人版、部分未知版两套手动对照，各两图。另一窗口撤选并指定偏好套 a8847a1b，迟到任务 d6ae5f52 → bfd36dfc 仍交付江涛原套 8d8c02ca。关闭双方窗口后独立重读江涛成员、角色空选角、原两套六图及两套上传对照、任务及文件，九次图片、零次文字。五次定妆任务及实际位置如下。

- 4ee63da5 → beaa05d3，FRONT，参考 0ab4f355、60dbd354、4f1bb3b8。
- 248095b6 → 9ad9951a，LEFT，参考 750c54c8。
- d9d53a36 → 081322d5，LEFT，参考 9ad9951a。
- 7bae8064 → 3057e77e，FRONT，参考 81b45e36、60dbd354、4f1bb3b8。
- 3f1d8138 → face9e29，FRONT，参考 81b45e36、beaa05d3。

### 引入复验及资料更新矩阵

- 输出 2c6975af → 0cac8734，摘要 76717cd52070。
- 甲角色 7e05586c，制服 1ad09d35。
- 雨夜，预览 9b805c74，请求 97cd8a18，任务 05116ce7。
- 演员 12638abe，套 fd30a819，成员 49008aad，FRONT，提示词 20fc4cd13ac8，参考 identity 65a8cb31。
- 输出 05116ce7 → 6488b843，摘要 e2ac735cf9f4。
- 工装，预览 768b6162，请求 aafabd77，任务 b77ceae7。
- 演员 12638abe，套 f22d24e4，成员 50952e1c，LEFT，提示词 31785054ca4d，参考 identity 65a8cb31。
- 输出 b77ceae7 → cef38077，摘要 8c079a85c836。
- 工装，预览 04351d80，请求 ca5f3003，任务 ad8eb3d1。
- 演员 12638abe，套 f22d24e4，成员 5b9663cd，LEFT，提示词 b13ba3984e6e，参考 design cef38077。
- 输出 ad8eb3d1 → 917c4dd3，摘要 da89810a0eea。
- 工装 · 张晨，预览 f6c9879a，请求 c691411e，任务 18c3991e。
- 演员 d0559205，套 828ea4f5，成员 639a9909，FRONT，提示词 23e3465dfb26，参考 identity 096f45ab、costume be05cbdc、prop 49dc10da。
- 输出 18c3991e → 47c1d35b，摘要 35b27e8b9866。
- 工装，预览 57b9c5a1，请求 22a8cfb7，任务 44181a34。
- 演员 d0559205，套 f22d24e4，成员 47348ce5，FRONT，提示词 0127616c3917，参考 identity 096f45ab、design db2327a1、costume be05cbdc、prop 49dc10da。
- 输出 44181a34 → b6d9e319，摘要 8c303abb6284。

本轮甲 60575dae、乙 12638abe、乙二 e3e46249、张晨 d0559205。完成资料更新矩阵后继续到换角、删除库来源，关闭原页重读乙角色 fa7e4a6d 及三套、甲任务及四人档案。六次图片、零次文字，原件摘要与下载一致。

## 布局与结论

按 [36](36.md)、[37](37.md)、[38](38.md)、[39](39.md) 的入口和操作，把各脚本 PASS 行分别拆成宽高、语言和主题，与十个规格尺寸 × en-US、zh-CN × mist、solid 独立比较。下表每行均逐键相等，实际尺寸与交互策略详见各票记录。复验没有新增真机覆盖。

| 路径 | 通过行 / 唯一键 | 实际到达 |
| --- | --- | --- |
| 列表档案 | 40 / 40 | 项目 7dcf1a81，库和项目分别返回，最后到 roles，档案和默认不变，零调用 |
| 候选恢复 | 40 / 40 | 比较与选择返回，三项仍归档未采用，未新增实收，后续旅程通过 |
| 选角造型 | 40 / 40 | 来源、预览、原套及重制套往返，选角和实收不变，后续旅程通过 |
| 资料更新 | 40 / 40 | 取消预览与返回编辑焦点均恢复，快照不变，后续旅程通过 |
| 有效子集 | 1 / 1 | 仅 683x384-en-US-mist，项目 d44469b8 回到 roles，零调用 |

按票据 Comments 前的条件复算，46 票 190 项，186 项勾选，09、18、45、46 各一项未勾。保留 09 原模板、18 同名限制、16 与 18 原失败轮次的实收缺证及 [46](46.md) 所列其他未验范围。未修改产品、领域规则或受控提供方实现，真实服务、真实质量和实际切换未验证。
