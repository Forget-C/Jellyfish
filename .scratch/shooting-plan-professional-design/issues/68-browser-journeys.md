# 68: 浏览器完整与受限主路径

**What to build:** 从两种真实入口使用 S07 完整与受限成果，验证多方案、局部核对、同步复制、重开和交接。（S08 用户故事 1、2、3、9、27、35、38、59、119、123、126、128、129、130）

**Blocked by:** 09, 27, 31, 50, 55, 56, 57

**Status:** ready-for-agent

**验收边界**　走真实浏览器、公开 API、隔离后端及数据库。智能操作经实际 Worker、Agent、Skill、工具与本地受控提供方，核对实收、回执和方案重读。S07 第 57 票真实交接与 S08 两个入口。不得用预置方案代替实际创建。

- [x] 从章节「画布」及剧本快捷操作分别进入，核对无方案、有方案、保存失败和独立画布。用完整稿与受限稿验证资格不足、局部未决和可继续范围。
- [x] 以纯文字建立同章两套方案，安排不连续场次、采用项目要求、处理制作取舍与定向补查。分别走主动设计和直达分镜准备，检查建议、人工保护、局部采用及未授权范围。
- [x] 经任务定位、离开重开、原稿继续、差异预览、主动同步、复制及放弃后，用新会话公开重读，核对剧本、专业安排、待办和合法引用仍对应正确方案。
- [x] 给出完整及受限结果的实际交接范围。上游缺失时标出最后可证位置，真实配对、交付和模型质量未进入的步骤不能计作通过。核对无额外制作调用。

## Comments

从 `d4e072859` 开始，应用修正 `29956621e`，合入 `5c9872cea` 后为 `42c14332e`。实际 Chrome、Node 24.22.1、独立虚拟环境、每组新建 SQLite，默认租户管理员。沿用 [S07 第 57 票](../../chapter-structured-script/evidence/57.md)、[审查](../../chapter-structured-script/evidence/review.md)及[联合补验](../../actor-reuse-and-updates/evidence/joint-s05a2-s05a3-s04b-s07.md)的来源限制。下列编号均取本次公开结果前八位。没有导入旧章节、预建方案或向真实提供方发送请求。

### 两份可重开的车间方案

从故事理解、采用身份、生成和保存剧本，经剧本快捷操作核对身份与范围，再从画布列表发起导演设计。Worker 经 Agent、专业技能和范围工具访问回环提供方。候选到达后正式导演决定仍为空，明确采用后重读，再由创作者手写美术、摄影和逐项声音。重开勾选本次工作、拟交付并点生成分镜，只检查准备，不授权下游制作。

| 组 | 章 / 剧本任务 / 方案 / 导演任务 | 实收与重开 |
| --- | --- | --- |
| 32 完整 | e21df9fb / f884d0dc / 0069e412 / 754f2564 | 六事件及一项拥有。导演实收一场六项，2 次文本、1 次工具、0 修正，估算输入输出 5873 / 238。采用眼镜交接引导视线。修订 10 六项视听可用，无需新增请求 |
| 32 受限 | daf5c754 / 0b8fa4f2 / 264c074b / ac9b0993 | 五事件及一项拥有。大纲 d1f9da52、dd642d9b 因末句缺判断拒绝。导演仅实收第六项 f80581c3，无眼镜、车间、工程师或林渡，2 次文本、1 次工具、0 修正，4746 / 241。局部取景可以贴近阿旧。修订 9 前五项可用，第六项显示缺少事件判断，交接仍缺声音，直达仅提示待补声音 |

两稿同为一场，工程师一直在车间外，林渡递出眼镜，阿旧接住才开始持有，物主未变。按正式稿逐项保留参与位置和仅提及关系。共用场内门框隔开内外的美术和门侧中景，各自保存。声音前五项为微风、摩擦、镜架轻响、脚步、林渡澄清。完整稿第六项只留环境声。受限稿 [71,78) 有「阿旧没有听见。」原文，缺少实际听闻事件，依赖判断须回上游核对。第六项声音由操作者主动留空，未证明系统会阻止所有依赖听闻的生成。两稿的导演、美术、摄影与声音分别留存 9/9、8/8，按一条导演内容、各一条场美术与摄影、六或五条声音计。新会话核对正式稿、正式内容、复查为空及媒体实收零。另停服重启，沿用原隔离库再经章节行「画布」重开，详情一致，未发起设计和媒体请求。

33 首稿 ccca2c25 / 9c7aeefa，第二组 3c40d645 / a3850fb0 从同章第 1 条历史改成第 2 条，四身份、13 处指代、六事件及一项拥有。首稿未听见，改稿听清但不信。复验至正式剧本重读、进入准备和大纲回执，未挪用 32 方案。首次第二稿被旧白名单拦住，经核实正式改稿会预览来源影响，限定仅第 2 稿多一次本章 source-preview 后从空库通过。

### 独立样本与首个偏离

- 双入口章 454543fb。空动作保存失败留在剧本，无方案时有效稿可直接进入准备。独立章节画布 be4401be 保留试拍文本，另建 5308ee73 没有该文本。从此方案回剧本改稿后「保存并查看画布」曾带 prepare 自动重开原方案。修复后停在列表，可选较早剧本方案或独立画布。普通「返回」仍恢复原方案与摄影位置。旧稿、改名和画布内容逐一重读，任务列表不变。
- 身份失败章 cb09ad12 回故事理解，确认空清单章 ffb64376 可准备。后者两套纯文字方案，20 场选 8、1、5、3。11d2bc33 修订 8 保留共同方向、采用项目美术清空、自定义剪辑。另一方案和项目不变。章 279ec4de 另验 1、3、5 场共同冷光，第 3 场梦境暖光例外，改月光时仅第 1 场美术需复查。车间单场没有跨场共同设计与例外。
- 对象方案 3f96925c 批量取舍后，定向补查 f6579935 首轮仅收到 decor 木椅与花瓶，2 次文本、1 次工具。选木椅、暂缓花瓶，重查不重复创建，越界建议拒绝。人工排除、保留形象和用途重开一致。
- 方案 df3a680b 的候选 2a95c72f 与人工输入分别筛选、切换。先保存人工改动到修订 8，刷新再采用另一场备选 2 到修订 9。新会话重读两项均在，越界改阐述 409、只读主体 403。
- 直达方案 ce6eddf9，e77256af 实收空院与远处鸟鸣，2 次文本、1 次工具，不含车门、黑场或后改项目要求。取消授权无创建。采用后重开可用，改声音要求后只提示复查。列表中的场所选项曾干扰计数，改为检查协作条目本身。修订 5 工作 1、3、5、8，拟交付只选 1、3，能看到共同远距、第 3 场靠近例外与来客阿青，无第 5、8 场正文。
- 任务定位 4c4bc816，组合 a0083d2f、分开 84ab0e33，累计 8 次文本、4 次工具，摄影失败、声音受阻、美术未自动采用。刷新定位第 2 场摄影。恢复权限后旧窗口编辑权曾阻止同步，显式核对编辑权、需要时接管。同步拆场后旧任务不按同文猜新位置，放弃后无法重开。导演重开亦改为点「返回画布列表」正常释放编辑权。
- 章 871a0a40 的 05a2fbd5 在 1280 和 375 宽预览、取消，旧稿可继续，错误编辑凭据与旧修订均 409。确认同步后新会话核对正式稿、拍摄顺序、阐述和美术。灰衣白帽、灯灭后切黑转待核对，另一套不变。
- 章 cd5f5af5，来源 0fe0b051 复制为 32903fc5，任务 30bd4f9e 在途禁止放弃。结束后重新确认，新会话来源 404，副本不变，空白参考图片仅余副本使用，删除文件 409，独立画布 3d4ca13c 未变。另验删章后无残留方案占用。图片为本地测试文件，未生成媒体。
- 导演建议 d4e17397，重试找回原任务 2ac19763，至此累计 4 次文本、2 次工具。主动再做时修改、清空、复用建议，实收逐轮核对至 12 次，最终只保留灯丝决定，后续请求不带临时建议，媒体实收为零。

### 第 70 票复验

根目录使用 Node 24，backend 下已独立执行 uv sync --frozen，front 下 pnpm install --frozen-lockfile。每次首次执行分配新目录，禁止将旧目录用作建库输入。仅最后两条重开已完成的真实样本。重开利用隔离服务的 resume 模式，不补种数据、不领取任务。下列目录只在本机有效。

```sh
export CANVAS_TEST_PYTHON="$PWD/backend/.venv/bin/python"
unset CANVAS_BROWSER_DATABASE_URL JELLYFISH_BROWSER_OUTPUT
samples=$(mktemp -d)
JELLYFISH_BROWSER_OUTPUT="$samples/32b" node front/tests/chapterSingle.browser.mjs --handoff --delivery --direction --journey
JELLYFISH_BROWSER_OUTPUT="$samples/32L" node front/tests/chapterSingle.browser.mjs --handoff --delivery --direction --journey --review
S07_SCRIPT_REVISION=1 node front/tests/chapterClarification.browser.mjs --basis --delivery
S07_SCRIPT_REVISION=2 node front/tests/chapterClarification.browser.mjs --basis --delivery
node front/tests/chapterScriptBasis.browser.mjs
node front/tests/shootingPreparation.browser.mjs
node front/tests/shootingPreparation.browser.mjs --shared
node front/tests/shootingObjects.browser.mjs --check
node front/tests/shootingPreparation.browser.mjs --direction --multi --manual-first
node front/tests/shootingPreparation.browser.mjs --guidance
node front/tests/shootingTeam.browser.mjs --navigation
node front/tests/shootingHandoff.browser.mjs
node front/tests/shootingPreparation.browser.mjs --sync
node front/tests/shootingPreparation.browser.mjs --discard
JELLYFISH_BROWSER_OUTPUT="$samples/32b" node front/tests/shootingReopen.browser.mjs
JELLYFISH_BROWSER_OUTPUT="$samples/32L" node front/tests/shootingReopen.browser.mjs --review
```

并行启动时 33 第二版与建议场景曾加载超时，独立空库复跑通过。未带 --direction 的 --multi 仅走普通两方案流程，已用上列完整命令重跑。前端 typecheck、ChaptersTab ESLint、测试脚本 no-undef 和 git diff --check 通过，测试日志有 no-console 警告，Vite 仍有嵌套 CSS 和动态导入警告。合并时保留 66 迟到核对和本票新会话读，SQLite 复验放弃。没有重跑 MySQL、全量、布局矩阵或真实模型。未验证自主判断质量、真实费用、实际选角、分镜生成和等待、方案画布配对与交付、跨模块文件保护。见 [70](70-acceptance.md) 的后续范围。
